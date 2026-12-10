import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    if (req.method === "GET") {
      const householdId = String(req.query.householdId || "");
      if (!householdId) return res.status(400).json({ error: "Missing household." });
      await assertMember(householdId, user.id);
      const rows = await sql`
        SELECT id, title, description, mission_type, assigned_to, location_name,
          latitude, longitude, reward_xp, status, due_at, created_at, completed_at
        FROM missions WHERE household_id = ${householdId}
        ORDER BY CASE WHEN status = 'completed' THEN 1 ELSE 0 END, created_at DESC
      `;
      return res.status(200).json({ missions: rows });
    }
    if (req.method === "POST") {
      const { householdId, title, description, assignedTo, latitude, longitude, locationName, dueAt, rewardXp } = req.body || {};
      if (!householdId || !String(title || "").trim()) return res.status(400).json({ error: "A mission title is required." });
      await assertMember(String(householdId), user.id);
      const assigned = assignedTo && assignedTo !== "everyone" ? String(assignedTo) : null;
      if (assigned) await assertMember(String(householdId), assigned);
      const location = { name: String(locationName || "Mission location") };
      const rows = await sql`
        INSERT INTO missions (household_id, title, description, mission_type, assigned_to, location,
          latitude, longitude, location_name, reward_xp, status, due_at, created_by)
        VALUES (${householdId}, ${String(title).trim().slice(0,100)}, ${String(description || "").slice(0,500)},
          'side_quest', ${assigned}, ${JSON.stringify(location)}::jsonb,
          ${Number.isFinite(Number(latitude)) ? Number(latitude) : null},
          ${Number.isFinite(Number(longitude)) ? Number(longitude) : null},
          ${String(locationName || "Pinned location").slice(0,120)},
          ${Math.max(0, Math.min(5000, Number(rewardXp) || 250))}, 'available',
          ${dueAt ? new Date(dueAt) : null}, ${user.id})
        RETURNING id, title, description, mission_type, assigned_to, location_name, latitude, longitude,
          reward_xp, status, due_at, created_at, completed_at
      `;
      if (assigned) await sql`INSERT INTO mission_notifications (mission_id, user_id) VALUES (${rows[0].id}, ${assigned})`;
      return res.status(201).json({ mission: rows[0] });
    }
    if (req.method === "PATCH") {
      const { householdId, missionId, status } = req.body || {};
      if (!householdId || !missionId || !["available", "active", "completed"].includes(status)) return res.status(400).json({ error: "Invalid mission update." });
      await assertMember(String(householdId), user.id);
      const rows = await sql`UPDATE missions SET status = ${status},
        completed_at = CASE WHEN ${status} = 'completed' THEN now() ELSE NULL END
        WHERE id = ${missionId} AND household_id = ${householdId}
        RETURNING id, status`;
      if (!rows.length) return res.status(404).json({ error: "Mission not found." });
      return res.status(200).json({ mission: rows[0] });
    }
    return methodNotAllowed(res, ["GET", "POST", "PATCH"]);
  } catch (error) { return fail(res, error); }
}