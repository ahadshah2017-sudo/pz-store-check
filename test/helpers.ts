import http from "node:http";
import type { AddressInfo } from "node:net";
export type Routes = Record<string, { status?: number; type?: string; headers?: Record<string, string>; body?: string | Buffer | ((host: string, url: string) => string) }>;
export async function serve(routes: Routes) {
  const hits: string[] = [];
  const s = http.createServer((q, r) => {
    const path = q.url!.split("?")[0]; hits.push(path);
    const x = routes[path];
    if (!x) { r.writeHead(404, { "content-type": "text/html" }); r.end("<h1>Not found</h1>"); return; }
    r.writeHead(x.status ?? 200, { "content-type": x.type ?? "text/html; charset=utf-8", ...x.headers });
    r.end(typeof x.body === "function" ? x.body(q.headers.host!, q.url!) : x.body ?? "");
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${(s.address() as AddressInfo).port}`;
  return { host, url: `http://${host}/`, hits, close: () => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }) };
}
const filler = "We design and make sturdy canvas bags in small batches. Every bag is cut, sewn and checked by the same person. Read about our materials, our workshop and how to care for waxed canvas so that it lasts for many years of daily use. ".repeat(3);
export const shell = (main: string, o: { footer?: string; head?: string } = {}) => `<!doctype html><html lang="en"><head><link href="//cdn.shopify.com/s/files/theme.css"><script>Shopify.currency = {"active":"USD","rate":"1.0"};</script>${o.head ?? ""}</head><body><nav><a href="/collections/all">Shop</a><a href="/collections/bags">Bags</a><a href="/collections/new">New</a><a href="/pages/about">About us</a><a href="/blogs/news">News</a></nav><main>${main}</main><footer>${o.footer ?? footer}</footer></body></html>`;
export const footer = `<a href="/policies/refund-policy">Refund policy</a><a href="/policies/shipping-policy">Shipping policy</a><a href="/policies/privacy-policy">Privacy policy</a><a href="/policies/terms-of-service">Terms of service</a><a href="/pages/contact">Contact</a><a href="https://www.instagram.com/oakfieldbags">Instagram</a>`;
export const ld = (price: string, availability = "InStock") => `<script type="application/ld+json">{"@type":"Product","name":"x","offers":{"@type":"Offer","price":"${price}","priceCurrency":"USD","availability":"https://schema.org/${availability}"}}</script>`;
export const product = (handle: string, o: any = {}) => ({ title: o.title ?? "Canvas Tote Bag, Olive", handle, body_html: "<p>A sturdy tote.</p>", variants: [{ price: o.price ?? "48.00", compare_at_price: o.was ?? null, available: o.available ?? true }], images: o.images ?? [{ src: "https://cdn.shopify.com/a.jpg", width: 1600, height: 1600 }] });
const policy = (t: string) => shell(`<div class="shopify-policy__container"><h1>Policy</h1><p>${t}</p></div>`);
export const goodStore = (): Routes => ({
  "/": { body: shell(`<h1>Oakfield Bags</h1><p>Free 30-day returns on every bag.</p><p>${filler}</p>`) },
  "/policies/refund-policy": { body: policy("You can return any unused bag within 30 days of delivery. Email us to start a return and we will send a prepaid label. We refund your original payment method within 5 business days of getting the bag back.") },
  "/policies/shipping-policy": { body: policy("Orders leave our workshop in 1-2 business days. Delivery in the United States takes 3 to 5 business days and costs $6.") },
  "/policies/privacy-policy": { body: policy("We use your details to send your order and nothing else. Ask us at any time to delete them.") },
  "/policies/terms-of-service": { body: policy("These terms cover every order you place with Oakfield Bags. Prices are in US dollars.") },
  "/pages/contact": { body: shell(`<h1>Contact</h1><p>Email help@oakfieldbags.com or call (503) 555-0142.</p><p>Oakfield Bags LLC, 1420 Alder Street, Portland, OR 97205</p>`) },
  "/products.json": { type: "application/json", body: JSON.stringify({ products: [product("tote"), product("pack", { title: "Waxed Backpack, Navy", price: "120.00" }), product("pouch", { title: "Small Zip Pouch", price: "18.00", available: false })] }) },
  "/products/tote": { body: shell("<h1>Canvas Tote Bag, Olive</h1><p>$48.00</p>", { head: ld("48.00") }) },
  "/products/pack": { body: shell("<h1>Waxed Backpack, Navy</h1><p>$120.00</p>", { head: ld("120.00") }) },
  "/products/pouch": { body: shell("<h1>Small Zip Pouch</h1><p>Sold out</p>", { head: ld("18.00", "OutOfStock") }) },
});
