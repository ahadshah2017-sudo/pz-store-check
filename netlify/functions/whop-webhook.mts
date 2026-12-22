import type { Config, Context } from "@netlify/functions";
import { readScan } from "../../src/records.ts";
import { recordPayment, validSignature } from "../../src/whop.ts";
import { kv, reply, shop, track } from "../lib/common.ts";

export default async (req: Request, context: Context) => {
  const raw = await req.text(), { secret, plan } = shop();
  if (!validSignature(secret, req.headers, raw)) return reply({ error: "Bad signature" }, 401);
  let event: any;
  try { event = JSON.parse(raw); } catch { return reply({ error: "Bad body" }, 400); }
  // A storage failure must throw, so that Whop sends the event again.
  const store = kv(context), out = await recordPayment(store, event, plan);
  if (out.kind === "ignored") console.warn("Whop event ignored:", event?.type, out.why);
  if (out.kind === "unlocked") {
    const scan = await readScan(store, out.paid.scanId);
    context.waitUntil(track("purchase_completed", { channel: scan?.channel ?? "direct", plan: "report", amount_usd: out.paid.amountUsd }));
  }
  return reply({ ok: true });
};
export const config: Config = { path: "/api/whop", method: "POST" };
