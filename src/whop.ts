import { createHmac, timingSafeEqual } from "node:crypto";
import { isId, type KV, type PaidRecord } from "./records.ts";

/** Whop signs "{id}.{timestamp}.{raw body}" with the whole ws_ secret, as plain bytes. */
export function validSignature(secret: string, h: Headers, raw: string, now = Date.now()) {
  const id = h.get("webhook-id"), at = h.get("webhook-timestamp"), given = h.get("webhook-signature");
  if (!secret || !id || !at || !given || !/^\d{1,12}$/.test(at)) return false;
  if (Math.abs(now / 1000 - Number(at)) > 300) return false;
  const want = createHmac("sha256", secret).update(`${id}.${at}.${raw}`).digest();
  return given.split(" ").some((s) => {
    if (!s.startsWith("v1,")) return false;
    const got = Buffer.from(s.slice(3), "base64");
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

export type PaymentOutcome = { kind: "unlocked"; paid: PaidRecord } | { kind: "repeat" } | { kind: "ignored"; why: string };
/** Unlocks a report once. Delivery is at least once and in any order, so a repeat must change nothing. */
export async function recordPayment(kv: KV, event: any, plan: string, now = Date.now()): Promise<PaymentOutcome> {
  if (event?.type !== "payment.succeeded") return { kind: "ignored", why: "other event" };
  const d = event.data ?? {};
  if (d.status !== "paid") return { kind: "ignored", why: "not paid" };
  if ((d.variant_id ?? d.plan?.id) !== plan) return { kind: "ignored", why: "another product" };
  const scanId = d.metadata?.scan_id;
  if (!isId(scanId) || typeof d.id !== "string") return { kind: "ignored", why: "no report attached" };
  if (!(await kv.get(`scan/${scanId}`))) return { kind: "ignored", why: "report not found" };
  // Newer event versions send { amount: "39.00" }, older ones a plain number.
  const usd = Number(d.usd_total?.amount ?? d.usd_total ?? NaN);
  const paid: PaidRecord = { scanId, paymentId: d.id, paidAt: now, amountUsd: Number.isFinite(usd) ? usd : null };
  return (await kv.create(`paid/${scanId}`, paid)) ? { kind: "unlocked", paid } : { kind: "repeat" };
}

/** New keys follow Whop's newest rules unless a date is sent. Pinning one keeps a later change at Whop from breaking checkout. */
export const WHOP_VERSION = "2026-12-19";
export class WhopError extends Error {}
export async function createCheckout(o: { base: string; key: string; plan: string; scanId: string; origin: string }, send: typeof fetch = fetch) {
  const r = await send(`${o.base}/checkout_configurations`, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${o.key}`, "content-type": "application/json", "api-version-date": WHOP_VERSION },
    body: JSON.stringify({ mode: "payment", variant_id: o.plan, metadata: { scan_id: o.scanId }, redirect_url: `${o.origin}/report/?id=${o.scanId}` }),
  });
  if (!r.ok) {
    const e: any = await r.json().catch(() => null);
    throw new WhopError(`Whop answered ${r.status}: ${String(e?.error?.type ?? "")} ${String(e?.error?.message ?? e?.message ?? "").slice(0, 300)}`.trim());
  }
  const link = new URL((await r.json() as any).purchase_url, "https://whop.com");
  // Send buyers to Whop and nowhere else.
  if (link.protocol !== "https:" || !/(?:^|\.)whop\.com$/.test(link.hostname)) throw new Error("Unexpected checkout address");
  return link.href;
}
