import type { Config, Context } from "@netlify/functions";
import { readPaid, readScan } from "../../src/records.ts";
import { freeView } from "../../src/scan.ts";
import { createCheckout, WhopError } from "../../src/whop.ts";
import { kv, readJson, reply, shop, shopOpen, track } from "../lib/common.ts";

export default async (req: Request, context: Context) => {
  const body = await readJson(req), store = kv(context);
  const scan = await readScan(store, body?.id);
  if (!scan) return reply({ error: "This check has expired. Check your store again first." }, 404);
  const origin = new URL(req.url).origin;
  if (await readPaid(store, scan.id)) return reply({ url: `${origin}/report/?id=${scan.id}` });
  if (!freeView(scan.result).fullReportAdds) return reply({ error: "The free check already shows everything we found, so there is nothing to buy." }, 409);
  if (!shopOpen()) return reply({ error: "The full report is not on sale yet." }, 503);
  if (scan.channel !== "test") context.waitUntil(track("price_clicked", { channel: scan.channel, plan: "report" }));
  try { return reply({ url: await createCheckout({ ...shop(), scanId: scan.id, origin }) }); }
  catch (e) { console.error("Checkout failed:", (e as Error).message); 
    // The reason is shown on test previews only, never to customers.
    const detail = context.deploy.context !== "production" && e instanceof WhopError ? e.message : undefined;
    return reply({ error: "The payment page did not open. You have not been charged. Try again in a minute.", detail }, 502); }
};
export const config: Config = { path: "/api/checkout", method: "POST", rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 10 } };
