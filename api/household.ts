import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomBytes } from "node:crypto";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";
import { sendPush } from "./_push.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    if (req.method === "GET") {
      const rows = await sql`
        SELECT h.id, h.name, hm.role, hm.display_name
        FROM household_members hm JOIN households h ON h.id = hm.household_id
        WHERE hm.user_id = ${user.id}
        ORDER BY hm.joined_at ASC LIMIT 1
      `;
      if (!rows.length) return res.status(200).json({ household: null, members: [] });
      const household = rows[0];
      const members = await sql`
        SELECT user_id AS id, display_name AS name, role, profile_image
        FROM household_members WHERE household_id = ${household.id}
        ORDER BY joined_at ASC
      `;
      return res.status(200).json({ household, members });
    }
    if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
    const { action, name, displayName, code } = req.body || {};
    if (action === "create") {
      const householdName = String(name || "The Household").trim().slice(0, 60);
      const inviteCode = randomBytes(4).toString("hex").toUpperCase();
      const inserted = await sql`
        INSERT INTO households (name, invite_code, created_by)
        VALUES (${householdName}, ${inviteCode}, ${user.id})
        RETURNING id, name
      `;
      const household = inserted[0];
      await sql`INSERT INTO household_members (household_id, user_id, display_name, role)
        VALUES (${household.id}, ${user.id}, ${String(displayName || user.name).slice(0,50)}, 'owner')`;
      await sql`INSERT INTO property_maps (household_id, layout, updated_by)
        VALUES (${household.id}, '{"version":1}'::jsonb, ${user.id}) ON CONFLICT (household_id) DO NOTHING`;
      await sql`INSERT INTO household_invites (code, household_id, created_by)
        VALUES (${inviteCode}, ${household.id}, ${user.id})`;
      return res.status(201).json({ household, inviteCode, members: [{ id: user.id, name: String(displayName || user.name), role: "owner" }] });
    }
    if (action === "join") {
      const invite = await sql`SELECT household_id FROM household_invites
        WHERE code = ${String(code || "").trim().toUpperCase()}
        AND expires_at > now() AND uses < max_uses LIMIT 1`;
      if (!invite.length) return res.status(400).json({ error: "That crew code is invalid or expired." });
      const householdId = invite[0].household_id;
      const label = String(displayName || user.name).trim().slice(0,50) || "Player";
      await sql`INSERT INTO household_members (household_id, user_id, display_name, role)
        VALUES (${householdId}, ${user.id}, ${label}, 'member')
        ON CONFLICT (household_id, user_id) DO UPDATE SET display_name = EXCLUDED.display_name`;
      await sql`UPDATE household_invites SET uses = uses + 1 WHERE code = ${String(code).trim().toUpperCase()}`;
      const rows = await sql`SELECT id, name FROM households WHERE id = ${householdId}`;
      const members = await sql`SELECT user_id AS id, display_name AS name, role FROM household_members WHERE household_id = ${householdId} ORDER BY joined_at`;
      return res.status(200).json({ household: rows[0], members });
    }
    if (action === "setRole") {
      const { householdId, targetUserId, role } = req.body || {};
      if (!householdId || !targetUserId || !["parent", "member"].includes(role)) return res.status(400).json({ error: "Invalid crew role change." });
      const actor = await assertMember(String(householdId), user.id);
      if (actor.role !== "owner") return res.status(403).json({ error: "Only the household owner can promote or demote crew leaders." });
      if (String(targetUserId) === user.id) return res.status(400).json({ error: "You cannot change your own crew role." });
      const target = await assertMember(String(householdId), String(targetUserId));
      if (target.role === "owner") return res.status(403).json({ error: "The household owner role cannot be changed." });
      const rows = await sql`UPDATE household_members SET role = ${role} WHERE household_id = ${householdId} AND user_id = ${targetUserId} RETURNING user_id AS id, display_name AS name, role`;
      await sendPush(String(householdId), [String(targetUserId)], role === "parent" ? "PROMOTED TO CREW LEADER" : "CREW ROLE UPDATED", role === "parent" ? "You have been given crew leader rights." : "Your crew leader rights have been removed.", "/");
      return res.status(200).json({ member: rows[0] });
    }
    if (action === "invite") {
      const rows = await sql`SELECT household_id FROM household_members WHERE user_id = ${user.id} ORDER BY joined_at LIMIT 1`;
      if (!rows.length) return res.status(400).json({ error: "Create or join a household first." });
      const codeValue = randomBytes(4).toString("hex").toUpperCase();
      await sql`INSERT INTO household_invites (code, household_id, created_by) VALUES (${codeValue}, ${rows[0].household_id}, ${user.id})`;
      return res.status(201).json({ code: codeValue });
    }
    return res.status(400).json({ error: "Unknown action." });
  } catch (error) { return fail(res, error); }
}