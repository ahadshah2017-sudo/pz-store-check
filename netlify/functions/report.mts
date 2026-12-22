import type { Config, Context } from "@netlify/functions";
import { canRecheck, readPaid, readScan } from "../../src/records.ts";
import { scanStore } from "../../src/scan.ts";
import { kv, reply } from "../lib/common.ts";

export default async (req: Request, context: Context) => {
  const id = new URL(req.url).searchParams.get("id"), store = kv(context);
  const [scan, paid] = await Promise.all([readScan(store, id), readPaid(store, id)]);
  if (!scan) return reply({ error: "We could not find this report. Check that the link is complete." }, 404);
  if (!paid) return reply({ paid: false, store: scan.result.store }, 402);
  if (req.method === "POST") {
    if (!canRecheck(paid)) return reply({ error: "The 30 days of repeat checks for this report have ended." }, 403);
    const r = await scanStore(`https://${scan.result.store}/`, { deep: true, budgetMs: 45_000 });
    if (r.status !== "completed") return reply({ error: `${r.reason} Your earlier report is unchanged.` }, 502);
    scan.result = r;
    await store.set(`scan/${scan.id}`, scan);
  }
  return reply({ paid: true, canRecheck: canRecheck(paid), recheckUntil: new Date(paid.paidAt + 30 * 86_400_000).toISOString(), ...scan.result });
};
export const config: Config = { path: "/api/report", method: ["GET", "POST"], rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 40 } };
