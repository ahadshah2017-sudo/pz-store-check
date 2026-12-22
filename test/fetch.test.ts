import test from "node:test"; import assert from "node:assert/strict"; import zlib from "node:zlib";
import { guardedLookup, isPublicAddress, normaliseStoreUrl, safeFetch } from "../src/safe-fetch.ts"; import { serve } from "./helpers.ts";
test("private and special addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd12::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "nonsense"]) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ["23.227.38.65", "8.8.8.8", "172.32.0.1", "2620:127:f00f:e::", "2606:4700::1"]) assert.equal(isPublicAddress(ip), true, ip);
});
test("typed addresses are tidied or refused", () => {
  assert.equal(normaliseStoreUrl(" MyStore.com/products/x?y=1#z ").href, "https://mystore.com/");
  assert.equal(normaliseStoreUrl("http://shop.example.co.uk").href, "http://shop.example.co.uk/");
  for (const bad of ["", "localhost", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://[::1]/", "file:///etc/passwd", "ftp://a.com", "https://a.com:8080", "https://u:p@a.com", "http://db.internal", "javascript:alert(1)", "a b c"]) assert.throws(() => normaliseStoreUrl(bad), (e: Error) => e instanceof Error, bad);
});
test("a redirect to a private address is refused", async () => {
  const inner = await serve({ "/": { body: "secret" } });
  const outer = await serve({ "/": { status: 302, headers: { location: inner.url } }, "/loop": { status: 302, headers: { location: "/loop" } } });
  await assert.rejects(safeFetch(outer.url, { allowTestHost: outer.host }));
  assert.equal(inner.hits.length, 0);
  await assert.rejects(safeFetch(outer.url + "loop", { allowTestHost: outer.host }), /redirect/);
  await inner.close(); await outer.close();
});
test("a name that resolves to a private address is refused at the socket", async () => {
  // localhost really resolves here, so this exercises the guard and not a failed lookup.
  const err = await new Promise<Error | null>((ok) => guardedLookup("localhost", {}, (e) => ok(e)));
  assert.match(err!.message, /not on the public web/);
});
test("a compressed bomb stops at the size limit", async () => {
  const s = await serve({ "/": { headers: { "content-encoding": "gzip" }, body: zlib.gzipSync(Buffer.alloc(30_000_000)) } });
  const r = await safeFetch(s.url, { allowTestHost: s.host, maxBytes: 100_000 });
  assert.equal(r.body.length, 100_000); assert.equal(r.truncated, true); await s.close();
});
