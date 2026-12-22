import type { Config, Context } from "@netlify/functions";
import { createHash } from "node:crypto";
import { channelOf, kv, readJson, reply, track } from "../lib/common.ts";

export default async (req: Request, context: Context) => {
  const body = await readJson(req);
  const email = String(body?.email ?? "").trim().toLowerCase(), about = body?.about === "report" ? "report" : "monitor";
  if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(email)) return reply({ error: "Check the email address. It should look like name@example.com." }, 400);
  const channel = channelOf(body?.channel);
  const isNew = await kv(context).create(`email/${about}/${createHash("sha256").update(email).digest("hex")}`, { email, about, channel, at: new Date().toISOString() });
  if (isNew && channel !== "test") context.waitUntil(track("email_submitted", { channel, about }));
  return reply({ ok: true });
};
export const config: Config = { path: "/api/email", method: "POST", rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 5 } };
