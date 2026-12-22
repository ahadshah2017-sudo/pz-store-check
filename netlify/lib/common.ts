import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import { PostHog } from "posthog-node";
import type { KV } from "../../src/records.ts";

export const env = (k: string) => Netlify.env.get(k) ?? "";
export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" } });
export const channelOf = (x: unknown) => (/^[a-z0-9_-]{1,40}$/i.test(String(x ?? "")) ? String(x).toLowerCase() : "direct");

/** Reads a small JSON body, or null. */
export async function readJson(req: Request, max = 4000): Promise<any | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const t = await req.text();
  if (t.length > max) return null;
  try { const v = JSON.parse(t); return v && typeof v === "object" ? v : null; } catch { return null; }
}

/** Test deploys share storage with the live site unless the store name differs. */
export function kv(context: Context): KV {
  const live = context.deploy.context === "production";
  const s = getStore({ name: live ? "stayslisted" : "stayslisted-test", consistency: "strong" });
  return {
    get: (k) => s.get(k, { type: "json" }),
    set: async (k, v) => { await s.setJSON(k, v); },
    create: async (k, v) => (await s.setJSON(k, v, { onlyIfNew: true })).modified,
    delete: (k) => s.delete(k),
    keys: async (prefix) => (await s.list({ prefix })).blobs.map((b) => b.key),
  };
}

export const shop = () => ({ key: env("WHOP_API_KEY"), plan: env("WHOP_REPORT_PLAN"), secret: env("WHOP_WEBHOOK_SECRET"), base: env("WHOP_API_BASE") || "https://api.whop.com/api/v1" });
export const shopOpen = () => { const s = shop(); return Boolean(s.key && s.plan && s.secret); };

/** Anonymous counting only: every event gets a new random id, and no address, email or store name is sent. */
export async function track(event: string, properties: Record<string, unknown>) {
  const key = env("POSTHOG_KEY");
  if (!key) { if (env("CONTEXT") !== "production") console.warn("POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_KEY is configured"); return; }
  try {
    const client = new PostHog(key, { host: env("POSTHOG_HOST") || "https://us.i.posthog.com", flushAt: 1, flushInterval: 0 });
    client.capture({ distinctId: randomUUID(), event, properties: { ...properties, $process_person_profile: false, $geoip_disable: true } });
    await client.shutdown(2000);
  } catch (e) { console.warn("Analytics not sent:", (e as Error).message); }
}
