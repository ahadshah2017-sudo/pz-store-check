import { test } from "node:test"; import assert from "node:assert/strict"; import { createHmac } from "node:crypto";
import { canRecheck, cleanUp, newId, readPaid, readScan, saveScan, type KV } from "../src/records.ts";
import { createCheckout, recordPayment, validSignature } from "../src/whop.ts";
import { freeView } from "../src/scan.ts";
const mem = (): KV & { m: Map<string, any> } => { const m = new Map<string, any>(); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), create: async (k, v) => (m.has(k) ? false : (m.set(k, v), true)), delete: async (k) => void m.delete(k), keys: async (p) => [...m.keys()].filter((k) => k.startsWith(p)) }; };
const f = (id: string, n: number) => ({ id, severity: "problem", title: id, why: "w", fix: "f", basis: "good_practice", evidence: Array.from({ length: n }, (_, i) => ({ url: `https://x.test/${i}`, detail: "d" })) });
const scan = (findings: any[]) => ({ store: "x.test", status: "completed", findings, counts: { problem: findings.length, improve: 0, confirm: 0 }, passed: [], notChecked: [], coverage: {}, platform: "shopify", seconds: 1, checkedAt: "" }) as any;
const PLAN = "plan_report", SECRET = "ws_" + "ab".repeat(32), DAY = 86_400_000;
const pay = (scanId: string, o: any = {}) => ({ type: "payment.succeeded", data: { id: "pay_1", status: "paid", variant_id: PLAN, metadata: { scan_id: scanId }, usd_total: { amount: "39.00" }, ...o } });
const signed = (raw: string, at: number, secret = SECRET) => new Headers({ "webhook-id": "msg_1", "webhook-timestamp": String(at), "webhook-signature": "v1," + createHmac("sha256", secret).update(`msg_1.${at}.${raw}`).digest("base64") });

test("a correctly signed event is accepted; changed, old, foreign or unsigned ones are not", () => {
  const now = Date.now(), at = Math.floor(now / 1000), raw = '{"a":1}';
  assert.ok(validSignature(SECRET, signed(raw, at), raw, now));
  assert.ok(!validSignature(SECRET, signed(raw, at), raw + " ", now));
  assert.ok(!validSignature(SECRET, signed(raw, at - 301), raw, now));
  assert.ok(!validSignature(SECRET, signed(raw, at, "ws_other"), raw, now));
  assert.ok(!validSignature(SECRET, new Headers(), raw, now));
  assert.ok(!validSignature("", signed(raw, at, ""), raw, now), "an unset secret must never pass");
});
test("a payment unlocks its report once, however often it is delivered", async () => {
  const kv = mem(), id = await saveScan(kv, scan([f("a", 1)]), "tiktok");
  assert.equal(await readPaid(kv, id), null);
  assert.equal((await recordPayment(kv, pay(id), PLAN)).kind, "unlocked");
  assert.equal((await recordPayment(kv, pay(id), PLAN)).kind, "repeat");
  assert.equal((await readPaid(kv, id))!.amountUsd, 39);
});
test("unpaid, cheaper-product, unknown and other events unlock nothing", async () => {
  const kv = mem(), id = await saveScan(kv, scan([f("a", 1)]), "direct");
  for (const e of [pay(id, { status: "open" }), pay(id, { variant_id: "plan_one_dollar" }), pay(id, { variant_id: null }), pay(newId()), pay("../x"), pay(id, { metadata: null }), { type: "payment.failed", data: pay(id).data }, null, {}]) assert.equal((await recordPayment(kv, e, PLAN)).kind, "ignored");
  assert.equal(await readPaid(kv, id), null);
});
test("a storage failure is thrown, so Whop retries", async () => {
  const kv = mem(), id = await saveScan(kv, scan([]), "direct"); kv.create = async () => { throw new Error("down"); };
  await assert.rejects(recordPayment(kv, pay(id), PLAN));
});
test("checkout sends the pinned plan and report id, and only ever leads to Whop", async () => {
  let sent: any; const id = newId(), o = { base: "https://api.whop.com/api/v1", key: "k", plan: PLAN, scanId: id, origin: "https://s.test" };
  const answer = (url: string, status = 200) => (async (u: any, i: any) => { sent = { u, ...i }; return Response.json({ purchase_url: url }, { status }); }) as any;
  assert.equal(await createCheckout(o, answer("https://whop.com/checkout/ch_1/")), "https://whop.com/checkout/ch_1/");
  assert.equal(await createCheckout(o, answer("/checkout/ch_1/")), "https://whop.com/checkout/ch_1/");
  const b = JSON.parse(sent.body); assert.equal(b.variant_id, PLAN); assert.equal(sent.headers["api-version-date"], "2026-12-19"); assert.equal(b.metadata.scan_id, id); assert.equal(b.redirect_url, `https://s.test/report/?id=${id}`);
  for (const bad of ["https://evil.test/", "https://notwhop.com/", "https://whop.com.evil.test/", "http://whop.com/"]) await assert.rejects(createCheckout(o, answer(bad)));
  await assert.rejects(createCheckout(o, answer("https://whop.com/", 401)));
});
test("the free view hides the rest and says when a purchase would add nothing", () => {
  const v = freeView(scan([f("a", 9), f("b", 1), f("c", 1), f("secret-title", 1)]));
  assert.equal(v.findings[0].evidence.length, 3); assert.equal(v.findings[0].moreEvidence, 6); assert.ok(v.fullReportAdds); assert.ok(!JSON.stringify(v).includes("secret-title"));
  assert.ok(freeView(scan([f("a", 5)])).fullReportAdds); assert.ok(!freeView(scan([f("a", 3), f("b", 1)])).fullReportAdds); assert.ok(!freeView(scan([])).fullReportAdds);
});
test("free checks go after 30 days, paid reports stay a year", async () => {
  const kv = mem(), t0 = Date.now(), free = await saveScan(kv, scan([]), "d", t0), paid = await saveScan(kv, scan([]), "d", t0);
  await recordPayment(kv, pay(paid), PLAN, t0);
  assert.equal(await cleanUp(kv, t0 + 29 * DAY), 0); assert.equal(await cleanUp(kv, t0 + 31 * DAY), 1);
  assert.equal(await readScan(kv, free), null); assert.ok(await readScan(kv, paid));
  const p = (await readPaid(kv, paid))!; assert.ok(canRecheck(p, t0 + 29 * DAY)); assert.ok(!canRecheck(p, t0 + 31 * DAY));
  assert.equal(await cleanUp(kv, t0 + 366 * DAY), 1);
});
test("our signature check agrees with the example in Whop's documentation", () => {
  const id = "msg_bQPHmO2eBnHYtWWuxAN9K3Xd", at = 1786381404, raw = `{"id":"${id}","type":"payment.succeeded","api_version":"v1"}`;
  const h = new Headers({ "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": "v1,046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=" });
  assert.ok(validSignature("ws_" + "0123456789abcdef".repeat(4), h, raw, at * 1000));
});
test("older event versions, with a plan object and a plain amount, also unlock", async () => {
  const kv = mem(), id = await saveScan(kv, scan([]), "d");
  const o = await recordPayment(kv, pay(id, { variant_id: undefined, plan: { id: PLAN }, usd_total: 39 }), PLAN);
  assert.equal(o.kind, "unlocked"); assert.equal((await readPaid(kv, id))!.amountUsd, 39);
});
