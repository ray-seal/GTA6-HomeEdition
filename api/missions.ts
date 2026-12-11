import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    if (req.method === "GET") {
      const householdId = String(req.query.householdId || "");
      if (!householdId) return res.status(400).json({ error: "Missing household." });
      await assertMember(householdId, user.id);
      const [rows, totals] = await Promise.all([
        sql`SELECT id, title, description, mission_type, assigned_to, location_name,
          latitude, longitude, reward_xp, reward_mode, status, due_at, created_at, completed_at
          FROM missions WHERE household_id = ${householdId}
          ORDER BY CASE WHEN status = 'completed' THEN 1 ELSE 0 END, created_at DESC`,
        sql`SELECT user_id, COALESCE(SUM(xp), 0)::int AS xp
          FROM xp_ledger WHERE household_id = ${householdId} GROUP BY user_id`
      ]);
      const xpByUser = Object.fromEntries(totals.map((row: any) => [row.user_id, Number(row.xp)]));
      return res.status(200).json({ missions: rows, xpByUser });
    }
    if (req.method === "POST") {
      const { householdId, title, description, assignedTo, latitude, longitude, locationName, dueAt, rewardXp, rewardMode } = req.body || {};
      if (!householdId || !String(title || "").trim()) return res.status(400).json({ error: "A mission title is required." });
      await assertMember(String(householdId), user.id);
      const assigned = assignedTo && assignedTo !== "everyone" ? String(assignedTo) : null;
      if (assigned) await assertMember(String(householdId), assigned);
      const mode = ["everyone", "first", "individual"].includes(rewardMode) ? rewardMode : "everyone";
      const location = { name: String(locationName || "Mission location") };
      const rows = await sql`
        INSERT INTO missions (household_id, title, description, mission_type, assigned_to, location,
          latitude, longitude, location_name, reward_xp, reward_mode, status, due_at, created_by)
        VALUES (${householdId}, ${String(title).trim().slice(0,100)}, ${String(description || "").slice(0,500)},
          'side_quest', ${assigned}, ${JSON.stringify(location)}::jsonb,
          ${Number.isFinite(Number(latitude)) ? Number(latitude) : null},
          ${Number.isFinite(Number(longitude)) ? Number(longitude) : null},
          ${String(locationName || "Pinned location").slice(0,120)},
          ${Math.max(0, Math.min(5000, Number(rewardXp) || 250))}, ${mode}, 'available',
          ${dueAt ? new Date(dueAt) : null}, ${user.id})
        RETURNING id, title, description, mission_type, assigned_to, location_name, latitude, longitude,
          reward_xp, reward_mode, status, due_at, created_at, completed_at
      `;
      await sql`INSERT INTO mission_notifications (mission_id, user_id)
        SELECT ${rows[0].id}, hm.user_id FROM household_members hm
        WHERE hm.household_id = ${householdId} AND hm.user_id <> ${user.id}`;
      return res.status(201).json({ mission: rows[0] });
    }
    if (req.method === "PATCH") {
      const { householdId, missionId, status } = req.body || {};
      if (!householdId || !missionId || !["available", "active", "completed"].includes(status)) return res.status(400).json({ error: "Invalid mission update." });
      await assertMember(String(householdId), user.id);
      if (status !== "completed") {
        const rows = await sql`UPDATE missions SET status = ${status}, completed_at = NULL
          WHERE id = ${missionId} AND household_id = ${householdId} RETURNING id, status`;
        if (!rows.length) return res.status(404).json({ error: "Mission not found." });
        return res.status(200).json({ mission: rows[0], awardedXp: 0 });
      }
      const result = await sql`
        WITH locked AS (
          SELECT * FROM missions WHERE id = ${missionId} AND household_id = ${householdId} FOR UPDATE
        ),
        eligible AS (
          SELECT hm.user_id FROM household_members hm, locked m
          WHERE hm.household_id = m.household_id
            AND (m.assigned_to IS NULL OR m.assigned_to = hm.user_id)
            AND (m.reward_mode <> 'individual' OR hm.user_id = ${user.id})
            AND (m.reward_mode <> 'first' OR hm.user_id = COALESCE(m.assigned_to, ${user.id}))
            AND (m.reward_mode <> 'first' OR m.status <> 'completed')
        ),
        inserted AS (
          INSERT INTO xp_ledger (mission_id, household_id, user_id, xp, reward_mode)
          SELECT m.id, m.household_id, e.user_id, m.reward_xp, m.reward_mode
          FROM locked m JOIN eligible e ON true
          ON CONFLICT DO NOTHING
          RETURNING user_id, xp
        ),
        updated AS (
          UPDATE missions m SET
            status = CASE
              WHEN m.reward_mode IN ('everyone','first') AND (
                EXISTS (SELECT 1 FROM inserted) OR EXISTS (SELECT 1 FROM xp_ledger l WHERE l.mission_id = m.id)
              ) THEN 'completed'
              WHEN m.reward_mode = 'individual' AND (
                (SELECT COUNT(*) FROM xp_ledger l WHERE l.mission_id = m.id)
                + (SELECT COUNT(*) FROM inserted)
              ) >= (
                SELECT COUNT(*) FROM household_members hm WHERE hm.household_id = m.household_id
                  AND (m.assigned_to IS NULL OR hm.user_id = m.assigned_to)
              ) THEN 'completed'
              ELSE m.status
            END,
            completed_at = CASE
              WHEN m.reward_mode IN ('everyone','first') AND (
                EXISTS (SELECT 1 FROM inserted) OR EXISTS (SELECT 1 FROM xp_ledger l WHERE l.mission_id = m.id)
              ) THEN COALESCE(m.completed_at, now())
              WHEN m.reward_mode = 'individual' AND (
                (SELECT COUNT(*) FROM xp_ledger l WHERE l.mission_id = m.id)
                + (SELECT COUNT(*) FROM inserted)
              ) >= (
                SELECT COUNT(*) FROM household_members hm WHERE hm.household_id = m.household_id
                  AND (m.assigned_to IS NULL OR hm.user_id = m.assigned_to)
              ) THEN COALESCE(m.completed_at, now())
              ELSE m.completed_at
            END
          WHERE m.id = ${missionId} AND m.household_id = ${householdId}
          RETURNING m.id, m.status
        )
        SELECT updated.id, updated.status,
          COALESCE((SELECT SUM(xp) FROM inserted), 0)::int AS awarded_xp
        FROM updated
      `;
      if (!result.length) return res.status(404).json({ error: "Mission not found." });
      return res.status(200).json({
        mission: { id: result[0].id, status: result[0].status },
        awardedXp: Number(result[0].awarded_xp || 0)
      });
    }
    return methodNotAllowed(res, ["GET", "POST", "PATCH"]);
  } catch (error) { return fail(res, error); }
}
