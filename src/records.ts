import { randomBytes } from "node:crypto";
import type { ScanResult } from "./types.ts";

/** The small part of a key/value store we need. Netlify Blobs in production, a Map in tests. */
export interface KV {
  get(key: string): Promise<any | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Returns false when the key already exists. */
  create(key: string, value: unknown): Promise<boolean>;
  delete(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}
export interface ScanRecord { id: string; createdAt: number; channel: string; result: ScanResult }
export interface PaidRecord { scanId: string; paymentId: string; paidAt: number; amountUsd: number | null }

const DAY = 86_400_000;
export const FREE_DAYS = 30, REPORT_DAYS = 365, RECHECK_DAYS = 30;

/** 144 random bits. The id is the only key to a report, so it must not be guessable. */
export const newId = () => randomBytes(18).toString("base64url");
export const isId = (x: unknown): x is string => typeof x === "string" && /^[\w-]{24}$/.test(x);

export async function saveScan(kv: KV, result: ScanResult, channel: string, now = Date.now()) {
  const r: ScanRecord = { id: newId(), createdAt: now, channel, result };
  await kv.set(`scan/${r.id}`, r);
  return r.id;
}
export const readScan = async (kv: KV, id: unknown): Promise<ScanRecord | null> => (isId(id) ? kv.get(`scan/${id}`) : null);
export const readPaid = async (kv: KV, id: unknown): Promise<PaidRecord | null> => (isId(id) ? kv.get(`paid/${id}`) : null);
export const canRecheck = (p: PaidRecord, now = Date.now()) => now - p.paidAt < RECHECK_DAYS * DAY;

/** The privacy page promises these deletion times. */
export async function cleanUp(kv: KV, now = Date.now()) {
  let removed = 0;
  for (const key of await kv.keys("scan/")) {
    const id = key.slice(5), paid = await kv.get(`paid/${id}`) as PaidRecord | null;
    const scan = paid ? null : await kv.get(key) as ScanRecord | null;
    const expired = paid ? now - paid.paidAt > REPORT_DAYS * DAY : scan ? now - scan.createdAt > FREE_DAYS * DAY : false;
    if (expired) { await kv.delete(key); removed++; }
  }
  return removed;
}
