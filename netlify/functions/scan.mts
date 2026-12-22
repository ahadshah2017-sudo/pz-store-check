import type { Config, Context } from "@netlify/functions";
import { freeView, scanStore } from "../../src/scan.ts";
import { BlockedUrlError } from "../../src/safe-fetch.ts";
import { saveScan } from "../../src/records.ts";
import { channelOf, kv, readJson, reply, shopOpen, track } from "../lib/common.ts";

export default async (req: Request, context: Context) => {
  const body = await readJson(req);
  if (!body) return reply({ error: "Send the store address as JSON." }, 400);
  const channel = channelOf(body.channel);
  const send = (event: string, p: Record<string, unknown>) => { if (channel !== "test") context.waitUntil(track(event, { channel, ...p })); };
  try {
    const r = await scanStore(String(body.store ?? ""));
    if (r.status !== "completed") { send("scan_failed", { reason: r.reasonCode }); return reply(freeView(r)); }
    const id = await saveScan(kv(context), r, channel);
    send("scan_completed", { platform: r.platform, findings: r.findings.length, problems: r.counts.problem, seconds: r.seconds });
    return reply({ ...freeView(r), id, buy: shopOpen() });
  } catch (e) {
    if (e instanceof BlockedUrlError) { send("scan_failed", { reason: "address_not_allowed" }); return reply({ error: e.message }, 400); }
    console.error("Scan crashed:", e);
    send("scan_failed", { reason: "internal_error" });
    return reply({ error: "Something went wrong on our side. Try again in a minute." }, 500);
  }
};
export const config: Config = { path: "/api/scan", method: "POST", rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 6 } };
