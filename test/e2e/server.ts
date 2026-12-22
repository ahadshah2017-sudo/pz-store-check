/** Local rehearsal of the whole site: real functions, Netlify's own Blobs test server, a made-up store and a stand-in for Whop. */
import http from "node:http"; import { registerHooks } from "node:module"; import { createHmac } from "node:crypto"; import { existsSync, readFileSync, mkdtempSync } from "node:fs"; import { join, extname } from "node:path"; import { tmpdir } from "node:os";
import { BlobsServer } from "@netlify/blobs/server";
import { goodStore, product, shell, serve } from "../helpers.ts";
const blobs = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), "blobs-")), token: "t" }); const b = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${b.port}`, uncachedEdgeURL: `http://localhost:${b.port}`, token: "t", siteID: "s" })).toString("base64");
const store = goodStore();
const small = (n: number) => [{ src: "https://cdn.shopify.com/a.jpg", width: n, height: n }];
const bags = Array.from({ length: 140 }, (_, i) => product(`bag-${i}`, { title: `Canvas Bag, Colour ${i + 1}`, images: small(i % 9 === 0 ? 320 : 1600) }));
store["/products.json"] = { type: "application/json", body: (_h, u) => { const n = Number(new URL(u, "http://x").searchParams.get("page") ?? 1); return JSON.stringify({ products: bags.slice((n - 1) * 100, n * 100) }); } };
store["/policies/shipping-policy"] = { status: 404 };
store["/pages/contact"] = { body: shell("<h1>Contact</h1><p>Lorem ipsum dolor sit amet consectetur. Your address here.</p>") };
const made = await serve(store);
const PORT = Number(process.env.PORT ?? 8899), PLAN = "plan_report", SECRET = "ws_rehearsal";
const vars: Record<string, string> = { WHOP_API_KEY: "k", WHOP_REPORT_PLAN: PLAN, WHOP_WEBHOOK_SECRET: SECRET, WHOP_API_BASE: "https://whop.stand-in/api/v1" };
(globalThis as any).Netlify = { env: { get: (k: string) => vars[k] ?? (k.startsWith("NETLIFY_") ? process.env[k] : undefined) } };
export const seen: any = { checkouts: [], switches: vars };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, i: any) => {
  if (String(u).startsWith("https://whop.stand-in/")) { const x = JSON.parse(i.body); seen.checkouts.push(x); return Response.json({ id: "ch_1", purchase_url: `https://whop.com/checkout/ch_1/?back=${encodeURIComponent(x.redirect_url)}&scan=${x.metadata.scan_id}` }); }
  return realFetch(u, i);
}) as any;
// The scanner rightly refuses local addresses, so the rehearsal maps one made-up name to the local store.
process.env.REHEARSAL_HOST = made.host;
registerHooks({ resolve: (spec, ctx, next) => (spec.endsWith("/src/scan.ts") && ctx.parentURL?.includes("/netlify/functions/") ? { url: new URL("./scan-local.ts", import.meta.url).href, shortCircuit: true } : next(spec, ctx)) });
const names = ["scan", "checkout", "whop-webhook", "report", "email", "visit"];
const fns = await Promise.all(names.map((n) => import(`../../netlify/functions/${n}.mts`)));
const context: any = { deploy: { context: "dev" }, waitUntil: (p: Promise<unknown>) => void p };
export const webhook = (scanId: string, o: any = {}) => {
  const raw = JSON.stringify({ id: "msg_1", type: "payment.succeeded", data: { id: "pay_1", status: "paid", variant_id: PLAN, metadata: { scan_id: scanId }, usd_total: { amount: "39.00" }, ...o } }), at = String(Math.floor(Date.now() / 1000));
  return realFetch(`http://localhost:${PORT}/api/whop`, { method: "POST", body: raw, headers: { "webhook-id": "msg_1", "webhook-timestamp": at, "webhook-signature": "v1," + createHmac("sha256", SECRET).update(`msg_1.${at}.${raw}`).digest("base64") } });
};
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const csp = /Content-Security-Policy: (.*)/.exec(readFileSync("dist/_headers", "utf8"))![1];
const server = http.createServer(async (q, r) => {
  const url = new URL(q.url!, `http://localhost:${PORT}`);
  if (url.pathname.startsWith("/api/")) {
    const f = fns.find((x) => x.config.path === url.pathname && [x.config.method].flat().includes(q.method));
    if (!f) { r.writeHead(405).end(); return; }
    const chunks: Buffer[] = []; for await (const c of q) chunks.push(c as Buffer);
    if (url.pathname === "/api/scan" || (url.pathname === "/api/report" && q.method === "POST")) await new Promise((ok) => setTimeout(ok, 400));
    const res = await f.default(new Request(url, { method: q.method, headers: q.headers as any, body: q.method === "GET" ? undefined : Buffer.concat(chunks) }), context);
    r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(Buffer.from(await res.arrayBuffer())); return;
  }
  let p = join("dist", decodeURIComponent(url.pathname)); if (p.endsWith("/")) p += "index.html";
  const ok = existsSync(p) && extname(p); if (!ok) p = "dist/404.html";
  r.writeHead(ok ? 200 : 404, { "content-type": TYPES[extname(p)] ?? "text/plain", "content-security-policy": csp }); r.end(readFileSync(p));
}).listen(PORT);
export const close = async () => { server.closeAllConnections(); server.close(); await blobs.stop(); await made.close(); };
export { made };
