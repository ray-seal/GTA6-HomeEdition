import type { VercelRequest, VercelResponse } from "@vercel/node";
import { neon } from "@neondatabase/serverless";
import { createRemoteJWKSet, jwtVerify } from "jose";

const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
const JWKS = jwksUrl ? createRemoteJWKSet(new URL(jwksUrl)) : null;
export const sql = neon(process.env.DATABASE_URL || "");

export async function requireUser(req: VercelRequest) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !JWKS) throw new Error("UNAUTHORIZED");
  const { payload } = await jwtVerify(token, JWKS);
  if (!payload.sub) throw new Error("UNAUTHORIZED");
  return {
    id: String(payload.sub),
    email: typeof payload.email === "string" ? payload.email : "",
    name: typeof payload.name === "string" ? payload.name : "Player"
  };
}

export function methodNotAllowed(res: VercelResponse, methods: string[]) {
  res.setHeader("Allow", methods.join(", "));
  return res.status(405).json({ error: "Method not allowed" });
}

export function fail(res: VercelResponse, error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown error";
  if (message === "UNAUTHORIZED") return res.status(401).json({ error: "Please sign in again." });
  console.error("API error:", error);
  return res.status(500).json({ error: "Something went wrong. Please try again." });
}

export async function assertMember(householdId: string, userId: string) {
  const rows = await sql`
    SELECT hm.role, hm.display_name, h.name
    FROM household_members hm
    JOIN households h ON h.id = hm.household_id
    WHERE hm.household_id = ${householdId} AND hm.user_id = ${userId}
    LIMIT 1
  `;
  if (!rows.length) throw new Error("UNAUTHORIZED");
  return rows[0];
}