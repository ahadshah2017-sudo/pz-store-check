import type { Config, Context } from "@netlify/functions";
import { channelOf, readJson, reply, track } from "../lib/common.ts";

/** Counts a page view without cookies, visitor ids or full addresses. */
export default async (req: Request, context: Context) => {
  const body = await readJson(req, 1000), path = String(body?.path ?? "");
  if (/^\/(?:report\/|privacy\/|terms\/|refunds\/)?$/.test(path) && channelOf(body.channel) !== "test") context.waitUntil(track("$pageview", { channel: channelOf(body.channel), $pathname: path }));
  return reply({ ok: true });
};
export const config: Config = { path: "/api/visit", method: "POST", rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 } };
