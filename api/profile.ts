import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    const memberships = await sql`SELECT household_id FROM household_members WHERE user_id = ${user.id} ORDER BY joined_at LIMIT 1`;
    if (!memberships.length) return res.status(400).json({ error: "Join a household first." });
    const householdId = String(memberships[0].household_id);
    await assertMember(householdId, user.id);

    if (req.method === "GET") {
      const [profile, stats] = await Promise.all([
        sql`SELECT display_name, profile_image FROM household_members WHERE household_id = ${householdId} AND user_id = ${user.id} LIMIT 1`,
        sql`SELECT
          (SELECT COUNT(DISTINCT mission_id)::int FROM xp_ledger WHERE household_id = ${householdId} AND user_id = ${user.id}) AS missions_completed,
          (SELECT COALESCE(SUM(xp), 0)::int FROM xp_ledger WHERE household_id = ${householdId} AND user_id = ${user.id}) AS xp_earned,
          (SELECT COUNT(*)::int FROM missions WHERE household_id = ${householdId} AND created_by = ${user.id}) AS missions_created,
          (SELECT COUNT(*)::int FROM wanted_stars WHERE household_id = ${householdId} AND user_id = ${user.id}) AS stars_received,
          (SELECT COUNT(*)::int FROM wanted_stars WHERE household_id = ${householdId} AND user_id = ${user.id} AND cleared_at IS NOT NULL) AS stars_lost`
      ]);
      return res.status(200).json({ profile: profile[0], stats: stats[0] });
    }
    if (req.method === "PATCH") {
      const { displayName, profileImage } = req.body || {};
      const name = String(displayName || "").trim();
      if (name.length < 2 || name.length > 30) return res.status(400).json({ error: "Username must be between 2 and 30 characters." });
      const image = profileImage === undefined ? null : String(profileImage || "");
      if (image && (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(image) || image.length > 480000)) {
        return res.status(400).json({ error: "Choose a PNG, JPG, WEBP or GIF image smaller than 350 KB." });
      }
      const rows = image === null
        ? await sql`UPDATE household_members SET display_name = ${name} WHERE household_id = ${householdId} AND user_id = ${user.id} RETURNING display_name, profile_image`
        : await sql`UPDATE household_members SET display_name = ${name}, profile_image = ${image} WHERE household_id = ${householdId} AND user_id = ${user.id} RETURNING display_name, profile_image`;
      return res.status(200).json({ profile: rows[0] });
    }
    return methodNotAllowed(res, ["GET", "PATCH"]);
  } catch (error) { return fail(res, error); }
}
