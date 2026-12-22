import type { Config, Context } from "@netlify/functions";
import { cleanUp } from "../../src/records.ts";
import { kv } from "../lib/common.ts";
export default async (_req: Request, context: Context) => { console.log("Expired checks deleted:", await cleanUp(kv(context))); };
export const config: Config = { schedule: "20 3 * * *" }; // 03:20 UTC, 09:05 in Kathmandu
