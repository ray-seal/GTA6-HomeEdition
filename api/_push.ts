import webpush from "web-push";
import { sql } from "./_lib.js";

const publicKey = process.env.VAPID_PUBLIC_KEY || "";
const privateKey = process.env.VAPID_PRIVATE_KEY || "";
const subject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

if (publicKey && privateKey) webpush.setVapidDetails(subject, publicKey, privateKey);

export async function sendPush(householdId: string, userIds: string[], title: string, body: string, url = "/") {
  if (!publicKey || !privateKey || !userIds.length) return;
  const subscriptions = await sql`SELECT id, endpoint, p256dh, auth FROM push_subscriptions
    WHERE household_id = ${householdId} AND user_id = ANY(${userIds})`;
  await Promise.all(subscriptions.map(async (sub: any) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ title, body, url, icon: "/icon-192.png" }));
    } catch (error: any) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`;
      } else {
        console.error("Push delivery failed:", error?.message || error);
      }
    }
  }));
}
