// Fetches public web pages that strangers ask us to open.
// Refuses private networks, odd ports, huge bodies and endless redirects.
// The address check runs inside the socket lookup, so a name cannot pass the
// check and then resolve to a different, private address (DNS rebinding).
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

export class BlockedUrlError extends Error {}

const blocked = new net.BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(ip, bits, "ipv4");
// Only 2000::/3 is public IPv6. These ranges inside it are not, or can hide an IPv4 address.
for (const [ip, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  blocked.addSubnet(ip, bits, "ipv6");
const globalV6 = new net.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return !blocked.check(ip, "ipv4");
  if (kind === 6) return globalV6.check(ip, "ipv6") && !blocked.check(ip, "ipv6");
  return false;
}

/** Turns what a person typed into a store address, or throws with a plain message. */
export function normaliseStoreUrl(input: string): URL {
  const raw = String(input ?? "").trim();
  if (!raw || raw.length > 300) throw new BlockedUrlError("Enter your store address, such as mystore.com.");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new BlockedUrlError("That does not look like a store address.");
  }
  assertAllowedUrl(url);
  return new URL(url.origin + "/");
}

export function assertAllowedUrl(url: URL, allowTestHost?: string): void {
  if (allowTestHost && url.host === allowTestHost) return;
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new BlockedUrlError("Only web addresses can be checked.");
  if (url.username || url.password) throw new BlockedUrlError("Remove the user name or password from the address.");
  if (url.port && url.port !== "80" && url.port !== "443") throw new BlockedUrlError("Only standard web addresses can be checked.");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (net.isIP(host.replace(/^\[|\]$/g, ""))) throw new BlockedUrlError("Enter the store's name, not a number address.");
  if (!host.includes(".") || /\.(local|localhost|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/.test(host))
    throw new BlockedUrlError("That address is not on the public web.");
}

export interface FetchResult {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  text: string;
  truncated: boolean;
  redirected: boolean;
}
export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  accept?: string;
  range?: string;
  deadline?: number;
  allowTestHost?: string;
}

const USER_AGENT = "Mozilla/5.0 (compatible; StoreCheck/0.1; +https://pz-store-check.netlify.app)";

export const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    // One private answer is enough to refuse the name.
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
      return callback(new BlockedUrlError("That address is not on the public web."), "", 0);
    const pick = addresses.find((a) => a.family === 4) ?? addresses[0];
    if ((options as { all?: boolean }).all) (callback as any)(null, [pick]);
    else callback(null, pick.address, pick.family);
  });
};

function requestOnce(url: URL, o: FetchOptions, ms: number): Promise<Omit<FetchResult, "redirected">> {
  return new Promise((resolve, reject) => {
    const maxBytes = o.maxBytes ?? 3_000_000;
    const isTest = Boolean(o.allowTestHost && url.host === o.allowTestHost);
    const lib = url.protocol === "https:" ? https : http;
    let done = false;
    const finish = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const req = lib.request(url, {
      method: "GET",
      agent: false,
      lookup: isTest ? undefined : guardedLookup,
      headers: {
        "user-agent": USER_AGENT,
        accept: o.accept ?? "text/html,application/xhtml+xml,*/*;q=0.8",
        "accept-language": "en-US,en;q=0.9",
        "accept-encoding": o.range ? "identity" : "gzip, br, deflate",
        ...(o.range ? { range: o.range } : {}),
      },
    }, (res) => {
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      const stream = enc.includes("br") ? res.pipe(zlib.createBrotliDecompress())
        : enc.includes("gzip") ? res.pipe(zlib.createGunzip())
        : enc.includes("deflate") ? res.pipe(zlib.createInflate()) : res;
      const chunks: Buffer[] = [];
      let size = 0;
      const complete = (truncated: boolean) => finish(() => {
        const body = Buffer.concat(chunks);
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
        resolve({ url: url.href, status: res.statusCode ?? 0, headers, body, text: body.toString("utf8"), truncated });
      });
      // The size limit counts unpacked bytes, so a small "zip bomb" cannot fill memory.
      stream.on("data", (c: Buffer) => {
        if (done) return;
        const room = maxBytes - size;
        if (c.length >= room) { chunks.push(c.subarray(0, room)); complete(true); req.destroy(); return; }
        chunks.push(c); size += c.length;
      });
      stream.on("end", () => complete(false));
      stream.on("error", (e) => finish(() => reject(e)));
      res.on("error", (e) => finish(() => reject(e)));
      res.on("aborted", () => finish(() => reject(new Error("The connection closed early."))));
    });
    const timer = setTimeout(() => { finish(() => reject(new Error("The page took too long to answer."))); req.destroy(); }, ms);
    req.on("error", (e) => finish(() => reject(e)));
    req.end();
  });
}

export async function safeFetch(input: string | URL, o: FetchOptions = {}): Promise<FetchResult> {
  let url = new URL(input);
  const start = url.href;
  for (let hop = 0; hop <= (o.maxRedirects ?? 5); hop++) {
    assertAllowedUrl(url, o.allowTestHost);
    let ms = o.timeoutMs ?? 8000;
    if (o.deadline) ms = Math.min(ms, o.deadline - Date.now());
    if (ms <= 0) throw new Error("The check ran out of time.");
    const r = await requestOnce(url, o, ms);
    if (r.status >= 300 && r.status < 400 && r.headers.location) { url = new URL(r.headers.location, url); continue; }
    return { ...r, redirected: url.href !== start };
  }
  throw new Error("The address keeps redirecting.");
}
