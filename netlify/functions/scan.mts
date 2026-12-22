import type { Config, Context } from "@netlify/functions";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { PostHog } from "posthog-node";
import { freeView, scanStore } from "../../src/scan.ts";
import { BlockedUrlError } from "../../src/safe-fetch.ts";

const env = (k: string) => Netlify.env.get(k) ?? "";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
const sameSecret = (a: string, b: string) => Boolean(a && b) && timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

async function track(event: string, distinctId: string | null, properties: Record<string, unknown>) {
  const key = env("POSTHOG_KEY");
  if (!key) { if (env("CONTEXT") !== "production") console.warn("POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_KEY is configured"); return; }
  try {
    const client = new PostHog(key, { host: env("POSTHOG_HOST") || "https://us.i.posthog.com", flushAt: 1, flushInterval: 0 });
    client.capture({ distinctId: distinctId ?? randomUUID(), event, properties: { ...properties, ...(distinctId ? {} : { $process_person_profile: false }) } });
    await client.shutdown(2000);
  } catch (e) { console.warn("Analytics not sent:", (e as Error).message); }
}

export default async (req: Request, context: Context) => {
  if (Number(req.headers.get("content-length") ?? 0) > 4000) return reply({ error: "That request is too large." }, 413);
  let body: any;
  try { body = JSON.parse((await req.text()).slice(0, 4000)); } catch { return reply({ error: "Send the store address as JSON." }, 400); }
  const internal = sameSecret(req.headers.get("x-scan-key") ?? "", env("SCAN_KEY"));
  const channel = /^[a-z0-9_-]{1,40}$/i.test(String(body?.channel ?? "")) ? String(body.channel).toLowerCase() : "direct";
  const id = /^[\w-]{8,80}$/.test(req.headers.get("x-posthog-distinct-id") ?? "") ? req.headers.get("x-posthog-distinct-id") : null;
  // The store address is never sent to analytics. Our own test checks are not counted at all.
  const send = (event: string, p: Record<string, unknown>) => { if (!internal) context.waitUntil(track(event, id, { channel, ...p })); };
  try {
    const r = await scanStore(String(body?.store ?? ""));
    if (r.status === "completed") send("scan_completed", { platform: r.platform, findings: r.findings.length, problems: r.counts.problem, seconds: r.seconds });
    else send("scan_failed", { reason: r.reasonCode });
    // FULL_RESULTS is on only while we test on real stores. It must be off before launch.
    return reply(internal || env("FULL_RESULTS") === "1" ? { ...r, hidden: [] } : freeView(r));
  } catch (e) {
    if (e instanceof BlockedUrlError) { send("scan_failed", { reason: "address_not_allowed" }); return reply({ error: e.message }, 400); }
    console.error("Scan crashed:", e);
    send("scan_failed", { reason: "internal_error" });
    return reply({ error: "Something went wrong on our side. Try again in a minute." }, 500);
  }
};

export const config: Config = {
  path: "/api/scan",
  method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 6 },
};
