import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";
import { sendPush } from "./_push.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
    const { householdId, targetUserId, reason } = req.body || {};
    if (!householdId || !targetUserId) return res.status(400).json({ error: "Choose a crew member." });
    const actor = await assertMember(String(householdId), user.id);
    if (!["owner", "parent"].includes(actor.role)) return res.status(403).json({ error: "Only the crew owner or a crew leader can issue wanted stars." });
    const target = await assertMember(String(householdId), String(targetUserId));
    if (target.role === "owner") return res.status(403).json({ error: "The crew owner cannot be given a manual wanted star." });
    const result = await sql`WITH current_count AS (
      SELECT count(*)::int AS total FROM wanted_stars
      WHERE household_id = ${householdId} AND user_id = ${targetUserId} AND cleared_at IS NULL
    )
    INSERT INTO wanted_stars (household_id, user_id, reason)
    SELECT ${householdId}, ${targetUserId}, ${String(reason || "Crew leader penalty").trim().slice(0,120)}
    FROM current_count WHERE total < 5
    RETURNING id`;
    if (!result.length) return res.status(409).json({ error: "That player is already at the maximum five wanted stars." });
    await sendPush(String(householdId), [String(targetUserId)], "WANTED LEVEL INCREASED", `${actor.display_name} issued you a wanted star.`, "/");
    return res.status(201).json({ ok: true });
  } catch (error) { return fail(res, error); }
}
