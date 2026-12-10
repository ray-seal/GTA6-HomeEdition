import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";

const authAdapter = BetterAuthReactAdapter()(import.meta.env.VITE_NEON_AUTH_URL);
export const authClient = authAdapter.getBetterAuthInstance();

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = await authAdapter.getJWTToken(false);
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body as T;
}
