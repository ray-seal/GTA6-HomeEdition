import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertMember, fail, methodNotAllowed, requireUser, sql } from "./_lib.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const user = await requireUser(req);
    const memberships = await sql`SELECT household_id FROM household_members WHERE user_id = ${user.id} ORDER BY joined_at LIMIT 1`;
    if (!memberships.length) return res.status(400).json({ error: "Join a crew first." });
    const householdId = String(memberships[0].household_id);
    await assertMember(householdId, user.id);
    if (req.method === "GET") return res.status(200).json({ publicKey: process.env.VAPID_PUBLIC_KEY || "", configured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) });
    if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
    const { action, subscription } = req.body || {};
    if (action === "subscribe") {
      const endpoint = String(subscription?.endpoint || "");
      const p256dh = String(subscription?.keys?.p256dh || "");
      const auth = String(subscription?.keys?.auth || "");
      if (!endpoint.startsWith("https://") || !p256dh || !auth) return res.status(400).json({ error: "Invalid push subscription." });
      await sql`INSERT INTO push_subscriptions (household_id, user_id, endpoint, p256dh, auth)
        VALUES (${householdId}, ${user.id}, ${endpoint}, ${p256dh}, ${auth})
        ON CONFLICT (endpoint) DO UPDATE SET household_id = EXCLUDED.household_id,
          user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now()`;
      return res.status(200).json({ ok: true });
    }
    if (action === "unsubscribe") {
      await sql`DELETE FROM push_subscriptions WHERE household_id = ${householdId} AND user_id = ${user.id}`;
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown push action." });
  } catch (error) { return fail(res, error); }
}
