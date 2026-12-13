import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";
import { sendPush } from "./_push.js";

async function expireMissions(householdId: string) {
  const issued = await sql`
    WITH expired AS (
      UPDATE missions
      SET status = 'failed'
      WHERE household_id = ${householdId}
        AND status IN ('available', 'active')
        AND due_at IS NOT NULL
        AND due_at <= now()
      RETURNING id, household_id, assigned_to, assigned_to_users, title, due_at
    ),
    candidates AS (
      SELECT e.id AS mission_id, e.household_id, hm.user_id,
        'Timed out: ' || e.title AS reason, e.due_at
      FROM expired e
      JOIN household_members hm ON hm.household_id = e.household_id
        AND (COALESCE(cardinality(e.assigned_to_users), 0) = 0 AND (e.assigned_to IS NULL OR hm.user_id = e.assigned_to) OR hm.user_id = ANY(e.assigned_to_users))
    ),
    ranked AS (
      SELECT c.*,
        row_number() OVER (PARTITION BY c.user_id ORDER BY c.due_at, c.mission_id) AS penalty_number
      FROM candidates c
    ),
    active_counts AS (
      SELECT user_id, count(*)::int AS active_count
      FROM wanted_stars
      WHERE household_id = ${householdId} AND cleared_at IS NULL
      GROUP BY user_id
    )
    INSERT INTO wanted_stars (household_id, user_id, mission_id, reason)
    SELECT r.household_id, r.user_id, r.mission_id, r.reason
    FROM ranked r
    LEFT JOIN active_counts a ON a.user_id = r.user_id
    WHERE COALESCE(a.active_count, 0) + r.penalty_number <= 5
    ON CONFLICT (mission_id, user_id) WHERE mission_id IS NOT NULL DO NOTHING
    RETURNING user_id
  `;
  const recipients = [...new Set(issued.map((row: any) => String(row.user_id)))];
  await sendPush(householdId, recipients, "WANTED LEVEL INCREASED", "An overdue mission has failed. Your wanted level has increased.", "/");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    if (req.method === "GET") {
      const householdId = String(req.query.householdId || "");
      if (!householdId) return res.status(400).json({ error: "Missing household." });
      await assertMember(householdId, user.id);
      await expireMissions(householdId);
      const [rows, totals, stars] = await Promise.all([
        sql`SELECT id, title, description, mission_type, assigned_to, assigned_to_users, location_name,
          latitude, longitude, reward_xp, reward_mode, is_private, status, due_at, created_at, completed_at
          FROM missions WHERE household_id = ${householdId}
            AND (NOT is_private OR created_by = ${user.id} OR ${user.id} = ANY(COALESCE(assigned_to_users, CASE WHEN assigned_to IS NULL THEN NULL ELSE ARRAY[assigned_to] END)))
          ORDER BY CASE WHEN status = 'failed' THEN 2 WHEN status = 'completed' THEN 1 ELSE 0 END, created_at DESC`,
        sql`SELECT user_id, COALESCE(SUM(xp), 0)::int AS xp
          FROM xp_ledger WHERE household_id = ${householdId} GROUP BY user_id`,
        sql`SELECT user_id, count(*)::int AS stars
          FROM wanted_stars WHERE household_id = ${householdId} AND cleared_at IS NULL
          GROUP BY user_id`
      ]);
      const xpByUser = Object.fromEntries(totals.map((row: any) => [row.user_id, Number(row.xp)]));
      const wantedByUser = Object.fromEntries(stars.map((row: any) => [row.user_id, Number(row.stars)]));
      return res.status(200).json({ missions: rows, xpByUser, wantedByUser });
    }
    if (req.method === "POST") {
      const { householdId, title, description, assignedTo, isPrivate, latitude, longitude, locationName, dueAt, rewardXp, rewardMode } = req.body || {};
      if (!householdId || !String(title || "").trim()) return res.status(400).json({ error: "A mission title is required." });
      await assertMember(String(householdId), user.id);
      const assignedUsers: string[] = Array.isArray(assignedTo) ? [...new Set(assignedTo.map((id: unknown) => String(id)).filter(Boolean))] : assignedTo && assignedTo !== "everyone" ? [String(assignedTo)] : [];
      for (const memberId of assignedUsers) await assertMember(String(householdId), memberId);
      const assigned = assignedUsers[0] || null;
      const privateMission = Boolean(isPrivate) && assignedUsers.length > 0;
      const mode = ["everyone", "first", "individual", "assignee"].includes(rewardMode) ? rewardMode : "everyone";
      const location = { name: String(locationName || "Mission location") };
      const rows = await sql`
        INSERT INTO missions (household_id, title, description, mission_type, assigned_to, assigned_to_users, location,
          latitude, longitude, location_name, reward_xp, reward_mode, is_private, status, due_at, created_by)
        VALUES (${householdId}, ${String(title).trim().slice(0,100)}, ${String(description || "").slice(0,500)},
          'side_quest', ${assigned}, ${assignedUsers.length ? assignedUsers : null}, ${JSON.stringify(location)}::jsonb,
          ${Number.isFinite(Number(latitude)) ? Number(latitude) : null},
          ${Number.isFinite(Number(longitude)) ? Number(longitude) : null},
          ${String(locationName || "Pinned location").slice(0,120)},
          ${Math.max(0, Math.min(5000, Number(rewardXp) || 250))}, ${mode}, ${privateMission}, 'available',
          ${dueAt ? new Date(dueAt) : null}, ${user.id})
        RETURNING id, title, description, mission_type, assigned_to, assigned_to_users, location_name, latitude, longitude,
          reward_xp, reward_mode, is_private, status, due_at, created_at, completed_at
      `;
      await sql`INSERT INTO mission_notifications (mission_id, user_id)
        SELECT ${rows[0].id}, hm.user_id FROM household_members hm
        WHERE hm.household_id = ${householdId} AND hm.user_id <> ${user.id}
          AND (NOT ${privateMission} OR hm.user_id = ANY(${assignedUsers}))`;
      const recipients = await sql`SELECT user_id FROM household_members WHERE household_id = ${householdId} AND user_id <> ${user.id}
        AND (NOT ${privateMission} OR user_id = ANY(${assignedUsers}))`;
      await sendPush(String(householdId), recipients.map((r: any) => String(r.user_id)), "NEW CREW MISSION", String(title).trim().slice(0,100), "/");
      return res.status(201).json({ mission: rows[0] });
    }
    if (req.method === "PATCH") {
      const { householdId, missionId, status } = req.body || {};
      if (!householdId || !missionId || !["available", "active", "completed"].includes(status)) return res.status(400).json({ error: "Invalid mission update." });
      await assertMember(String(householdId), user.id);
      await expireMissions(String(householdId));
      if (status !== "completed") {
        const rows = await sql`UPDATE missions SET status = ${status}, completed_at = NULL
          WHERE id = ${missionId} AND household_id = ${householdId} AND status <> 'failed'
            AND (NOT is_private OR created_by = ${user.id} OR ${user.id} = ANY(COALESCE(assigned_to_users, CASE WHEN assigned_to IS NULL THEN NULL ELSE ARRAY[assigned_to] END))) RETURNING id, status`;
        if (!rows.length) {
          const existing = await sql`SELECT status FROM missions WHERE id = ${missionId} AND household_id = ${householdId}
            AND (NOT is_private OR created_by = ${user.id} OR ${user.id} = ANY(COALESCE(assigned_to_users, CASE WHEN assigned_to IS NULL THEN NULL ELSE ARRAY[assigned_to] END)))`;
          if (!existing.length) return res.status(404).json({ error: "Mission not found." });
          if (existing[0].status === "failed") return res.status(409).json({ error: "This mission has failed and can no longer be completed." });
          return res.status(409).json({ error: "Mission could not be updated." });
        }
        return res.status(200).json({ mission: rows[0], awardedXp: 0 });
      }
      const current = await sql`SELECT status FROM missions WHERE id = ${missionId} AND household_id = ${householdId}
        AND (NOT is_private OR created_by = ${user.id} OR ${user.id} = ANY(COALESCE(assigned_to_users, CASE WHEN assigned_to IS NULL THEN NULL ELSE ARRAY[assigned_to] END)))`;
      if (!current.length) return res.status(404).json({ error: "Mission not found." });
      if (current[0].status === "failed") return res.status(409).json({ error: "This mission has failed and can no longer be completed." });
      const result = await sql`
        WITH locked AS (
          SELECT * FROM missions WHERE id = ${missionId} AND household_id = ${householdId}
            AND (NOT is_private OR created_by = ${user.id} OR ${user.id} = ANY(COALESCE(assigned_to_users, CASE WHEN assigned_to IS NULL THEN NULL ELSE ARRAY[assigned_to] END))) FOR UPDATE
        ),
        eligible AS (
          SELECT hm.user_id FROM household_members hm, locked m
          WHERE hm.household_id = m.household_id
            AND (COALESCE(cardinality(m.assigned_to_users), 0) = 0 AND (m.assigned_to IS NULL OR m.assigned_to = hm.user_id) OR hm.user_id = ANY(m.assigned_to_users))
            AND (m.reward_mode <> 'individual' OR hm.user_id = ${user.id})
            AND (m.reward_mode <> 'first' OR hm.user_id = COALESCE(m.assigned_to, ${user.id}))
            AND (m.reward_mode <> 'assignee' OR hm.user_id = ANY(COALESCE(m.assigned_to_users, ARRAY[COALESCE(m.assigned_to, ${user.id})])))
            AND (m.reward_mode <> 'first' OR m.status <> 'completed')
        ),
        inserted AS (
          INSERT INTO xp_ledger (mission_id, household_id, user_id, xp, reward_mode)
          SELECT m.id, m.household_id, e.user_id, m.reward_xp, m.reward_mode
          FROM locked m JOIN eligible e ON true
          ON CONFLICT DO NOTHING
          RETURNING user_id, xp
        ),
        cleared AS (
          UPDATE wanted_stars ws
          SET cleared_at = now()
          WHERE ws.id IN (
            SELECT (
              SELECT star.id
              FROM wanted_stars star
              WHERE star.household_id = ${householdId}
                AND star.user_id = earned.user_id
                AND star.cleared_at IS NULL
              ORDER BY star.created_at ASC, star.id ASC
              LIMIT 1
            )
            FROM (SELECT DISTINCT user_id FROM inserted) earned
          )
          RETURNING ws.user_id
        ),
        updated AS (
          UPDATE missions m SET
            status = CASE
              WHEN m.reward_mode IN ('everyone','first','assignee') AND (
                EXISTS (SELECT 1 FROM inserted) OR EXISTS (SELECT 1 FROM xp_ledger l WHERE l.mission_id = m.id)
              ) THEN 'completed'
              WHEN m.reward_mode = 'individual' AND (
                (SELECT COUNT(*) FROM xp_ledger l WHERE l.mission_id = m.id)
                + (SELECT COUNT(*) FROM inserted)
              ) >= (
                SELECT COUNT(*) FROM household_members hm WHERE hm.household_id = m.household_id
                  AND (COALESCE(cardinality(m.assigned_to_users), 0) = 0 AND (m.assigned_to IS NULL OR hm.user_id = m.assigned_to) OR hm.user_id = ANY(m.assigned_to_users))
              ) THEN 'completed'
              ELSE m.status
            END,
            completed_at = CASE
              WHEN m.reward_mode IN ('everyone','first','assignee') AND (
                EXISTS (SELECT 1 FROM inserted) OR EXISTS (SELECT 1 FROM xp_ledger l WHERE l.mission_id = m.id)
              ) THEN COALESCE(m.completed_at, now())
              WHEN m.reward_mode = 'individual' AND (
                (SELECT COUNT(*) FROM xp_ledger l WHERE l.mission_id = m.id)
                + (SELECT COUNT(*) FROM inserted)
              ) >= (
                SELECT COUNT(*) FROM household_members hm WHERE hm.household_id = m.household_id
                  AND (COALESCE(cardinality(m.assigned_to_users), 0) = 0 AND (m.assigned_to IS NULL OR hm.user_id = m.assigned_to) OR hm.user_id = ANY(m.assigned_to_users))
              ) THEN COALESCE(m.completed_at, now())
              ELSE m.completed_at
            END
          WHERE m.id = ${missionId} AND m.household_id = ${householdId}
            AND EXISTS (SELECT 1 FROM locked)
          RETURNING m.id, m.status
        )
        SELECT updated.id, updated.status,
          COALESCE((SELECT SUM(xp) FROM inserted), 0)::int AS awarded_xp,
          (SELECT COUNT(*) FROM cleared)::int AS cleared_stars
        FROM updated
      `;
      if (!result.length) return res.status(404).json({ error: "Mission not found." });
      return res.status(200).json({
        mission: { id: result[0].id, status: result[0].status },
        awardedXp: Number(result[0].awarded_xp || 0),
        clearedStars: Number(result[0].cleared_stars || 0)
      });
    }
    return methodNotAllowed(res, ["GET", "POST", "PATCH"]);
  } catch (error) { return fail(res, error); }
}
