import test from "node:test"; import assert from "node:assert/strict"; import zlib from "node:zlib";
import { freeView, scanStore } from "../src/scan.ts"; import { contact, looksLikeAddress } from "../src/extract.ts"; import { goodStore, ld, product, serve, shell, footer, type Routes } from "./helpers.ts";
async function run(routes: Routes) { const s = await serve(routes); try { return await scanStore(s.url, { allowTestHost: s.host }); } finally { await s.close(); } }
const ids = (r: any) => r.findings.map((f: any) => f.id).filter((x: string) => x !== "no-https").sort();

test("a well-kept store gets no findings", async () => {
  const r = await run(goodStore());
  assert.equal(r.status, "completed"); assert.equal(r.platform, "shopify");
  assert.deepEqual(ids(r), []); assert.equal(r.coverage.products, 3); assert.ok(r.passed.length >= 10);
});
test("each planted fault is found, with evidence", async () => {
  const s = goodStore();
  s["/"].body = shell(`<h1>Oakfield</h1><p>60-day money back guarantee.</p><p>Pair text with an image to focus on your chosen product, collection, or blog post.</p><p>${"More words about our bags and workshop. ".repeat(20)}</p>`, { footer: footer.replace("instagram.com/oakfieldbags", "instagram.com/shopify").replace(/<a href="\/policies\/shipping-policy">.*?<\/a>/, "") });
  delete s["/policies/shipping-policy"];
  s["/policies/terms-of-service"] = { status: 404 };
  s["/pages/contact"].body = shell("<h1>Contact</h1><p>Phone: [INSERT PHONE NUMBER]</p><form action='/contact'><textarea></textarea></form>");
  s["/products.json"].body = JSON.stringify({ products: [
    product("tote", { title: "Canvas Tote - FREE SHIPPING", images: [{ src: "a", width: 400, height: 900 }, { src: "b", width: 900, height: 900 }] }),
    product("pack", { title: "WAXED BACKPACK NAVY LARGE", price: "120.00", was: "90.00", images: [] }), product("pouch", { title: "Small Zip Pouch", price: "0.00" })] });
  s["/products/tote"].body = shell("x", { head: ld("39.00") }); s["/products/pack"].body = shell("x", { head: ld("120.00", "OutOfStock") });
  const r = await run(s);
  assert.deepEqual(ids(r), ["address-missing", "compare-at-wrong", "contact-form-only", "default-social-links", "images-missing", "images-too-small", "placeholder-text", "price-mismatch", "price-zero", "return-window-conflict", "shipping-policy-missing", "stock-mismatch", "terms-policy-broken", "title-caps", "title-promo"]);
  for (const f of r.findings) { assert.ok(f.evidence.length > 0, f.id); assert.ok(f.fix && f.why, f.id); }
  assert.equal(r.findings.find((f) => f.id === "images-too-small")!.outOf, 3);
  const v = freeView(r); assert.equal(v.findings.length, 3); assert.equal(v.hidden.length, r.findings.length - 3); assert.ok(!JSON.stringify(v.hidden).includes("title"));
});
test("a policy that exists but is not linked is told apart from a missing one", async () => {
  const s = goodStore(); s["/"].body = (s["/"].body as string).replace(/<a href="\/policies\/refund-policy">.*?<\/a>/, "");
  assert.deepEqual(ids(await run(s)), ["refund-policy-unlinked"]);
});
test("return policies: no time limit, near-empty, and a plain no-returns rule", async () => {
  const p = (t: string) => { const s = goodStore(); s["/"].body = (s["/"].body as string).replace("Free 30-day returns on every bag.", ""); s["/policies/refund-policy"].body = shell(`<div class="shopify-policy__container">${t}</div>`); return run(s); };
  assert.deepEqual(ids(await p("If you are unhappy with your order please get in touch and we will do our best to help you. Items should be unused, in the original packaging and sent back with proof of purchase.")), ["refund-policy-no-window"]);
  assert.deepEqual(ids(await p("Contact us about returns and we will help.")), ["refund-policy-thin"]);
  assert.deepEqual(ids(await p("All sales are final. Because every bag is made to order we do not accept returns or exchanges, but we will always replace an item that arrives damaged or faulty. Send a photo of the damage by email.")), []);
});
test("a page that fails to load is not reported as missing", async () => {
  const s = goodStore(); s["/policies/refund-policy"] = { status: 503 }; s["/policies/shipping-policy"] = { status: 429 };
  const r = await run(s); assert.equal(r.counts.problem - r.findings.filter((f) => f.id === "no-https").length, 0, JSON.stringify(ids(r))); assert.ok(r.notChecked.some((n) => /did not load/.test(n)));
});
test("password, blocked, broken and JavaScript-only stores are not judged as faulty", async () => {
  assert.equal((await run({ "/": { status: 302, headers: { location: "/password" } }, "/password": { body: "<form action='/password'>" } })).reasonCode, "password_page");
  assert.equal((await run({ "/": { status: 403, body: "Just a moment..." } })).reasonCode, "blocked");
  assert.equal((await run({ "/": { status: 200, body: "<title>Just a moment...</title><p>Verify you are human</p>" } })).reasonCode, "blocked");
  assert.equal((await run({ "/": { status: 500 } })).reasonCode, "store_error");
  const js = await run({ "/": { body: "<html lang=en><div id=root></div><script src=a.js></script>" } });
  assert.equal(js.findings.filter((f) => f.severity === "problem" && f.id !== "no-https").length, 0); assert.ok(js.notChecked.some((n) => /JavaScript/.test(n)));
});
test("a converted currency is not called a price mismatch", async () => {
  const s = goodStore(); for (const h of ["tote", "pack", "pouch"]) s[`/products/${h}`].body = (s[`/products/${h}`].body as string).replace('"rate":"1.0"', '"rate":"0.92"').replace(/"price":"[\d.]+"/, '"price":"44.16"');
  const r = await run(s); assert.deepEqual(ids(r), []); assert.ok(r.notChecked.some((n) => /currency/.test(n)));
});
function png(w: number, h: number) { const b = Buffer.alloc(33); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; }
test("WooCommerce: prices use the store's decimals and image sizes are read from the files", async () => {
  const s = goodStore(); const html = (x: any) => String(x).replace("//cdn.shopify.com/s/files/theme.css", "/wp-content/plugins/woocommerce/a.css");
  for (const k of Object.keys(s)) if (typeof s[k].body === "string" && !k.endsWith(".json")) s[k].body = html(s[k].body);
  s["/small.png"] = { type: "image/png", body: png(300, 300) };
  s["/wp-json/wc/store/v1/products"] = { type: "application/json", body: (host: string) => JSON.stringify([{ name: "Tote &amp; Co", permalink: `http://${host}/products/tote`, prices: { price: "4800", regular_price: "4800", currency_minor_unit: 2 }, is_in_stock: true, images: [{ src: `http://${host}/small.png` }] }]) };
  const r = await run(s); assert.equal(r.platform, "woocommerce"); assert.deepEqual(ids(r), ["images-too-small"]); assert.match(r.findings.find((f) => f.id === "images-too-small")!.evidence[0].detail, /Tote & Co.*300 x 300/);
});
test("contact details are recognised in common forms", () => {
  const key = 0x5a, mail = "help@shop.com", cf = [key, ...[...mail].map((c) => c.charCodeAt(0) ^ key)].map((n) => n.toString(16).padStart(2, "0")).join("");
  assert.deepEqual(contact(`<body><span data-cfemail="${cf}">[email protected]</span></body>`, "https://a.com").emails, [mail]);
  assert.equal(contact("<body>Call us: +44 20 7946 0958</body>", "https://a.com").phones.length, 1);
  assert.equal(contact("<body>logo@2x.png you@example.com SKU 123-456</body>", "https://a.com").emails.length, 0);
  for (const a of ["1420 Alder Street", "PO Box 881", "Austin, TX 78701", "London EC1V 2NX", "Toronto ON M5V 2T6", "Hauptstraße 12"]) assert.ok(looksLikeAddress(a), a);
  for (const a of ["Save 20 off today", "Open 24 hours", "Size 10 shoes"]) assert.ok(!looksLikeAddress(a), a);
});

test("default text from Shopify's Dawn theme is recognised", async () => {
  for (const t of ["Tell your brand's story through images", "Slideshow about our brand", "Talk about your brand", "Share contact information, store details, and brand content with your customers.", "Share information about your brand with your customers. Describe a product, make announcements, or welcome customers to your store."]) {
    const s = goodStore(); s["/"].body = (s["/"].body as string).replace("<h1>Oakfield Bags</h1>", `<h2>${t}</h2>`);
    assert.deepEqual(ids(await run(s)), ["placeholder-text"], t);
  }
});
test("a long catalogue says where the check stopped", async () => {
  const s = goodStore(); s["/products.json"].body = JSON.stringify({ products: Array.from({ length: 100 }, () => product("tote")) });
  assert.ok((await run(s)).notChecked.includes("Products after the first 100."));
});

// Each of these was a wrong finding on a real store on 22 December 2026.
const swap = (s: Routes, path: string, from: string | RegExp, to: string) => { s[path] = { body: (s[path].body as string).replace(from, to) }; return s; };
const long = "You can return any unused bag within 30 days of delivery. Email us to start a return and we will send a prepaid label. We refund your original payment method within 5 business days of getting the bag back.";
test("real store: a scrambled e-mail address is not template text", async () => {
  assert.deepEqual(ids(await run(swap(goodStore(), "/pages/contact", "Email help@oakfieldbags.com", "Email [email protected] or"))), []);
  assert.deepEqual(ids(await run(swap(goodStore(), "/pages/contact", "Email help@oakfieldbags.com", "Email [your email here] or"))), ["placeholder-text"]);
});
test("real store: an empty cart drawer is not mistaken for the policy", async () => {
  const s = swap(goodStore(), "/", '/policies/refund-policy"', '/pages/returns"');
  s["/pages/returns"] = { body: `<html lang=en><body><main>Your basket is currently empty. Continue shopping</main><div class="rte"><h1>Returns</h1><p>${long}</p></div></body></html>` };
  assert.deepEqual(ids(await run(s)), []);
});
test("real store: a returns page drawn by JavaScript is not called empty when a full policy exists", async () => {
  const s = swap(goodStore(), "/", '/policies/refund-policy"', '/pages/returns"'); s["/pages/returns"] = { body: "<html lang=en><body><main>Still have questions? Contact us</main></body></html>" };
  assert.deepEqual(ids(await run(s)), []);
  delete s["/policies/refund-policy"];
  const r = await run(s); assert.deepEqual(ids(r), ["refund-policy-unreadable"]); assert.equal(r.findings.find((f) => f.id === "refund-policy-unreadable")!.severity, "confirm");
});
test("real store: a web designer's e-mail in the footer is not a second business", async () => {
  assert.deepEqual(ids(await run(swap(goodStore(), "/", "</footer>", '<a href="mailto:info@designstudio.com">Site by Design Studio</a></footer>'))), []);
});
test("real store: policies kept inside an FAQ are reported as such, not as missing", async () => {
  const s = swap(goodStore(), "/", /<a href="\/policies\/(?:refund|shipping)-policy">.*?<\/a>/g, ""); s["/"] = { body: (s["/"].body as string).replace("<footer>", '<footer><a href="/pages/faq">FAQ</a>') };
  delete s["/policies/refund-policy"]; delete s["/policies/shipping-policy"]; s["/pages/faq"] = { body: shell(`<h1>FAQ</h1><p>Can I return a bag? ${long}</p><p>How long does shipping take? 3 to 5 days.</p>`) };
  const r = await run(s); assert.deepEqual(ids(r), ["refund-policy-in-help", "shipping-policy-in-help"]); assert.ok(r.findings.filter((f) => f.id !== "no-https").every((f) => f.severity === "confirm"));
});
test("real store: a returns portal on another website is not called missing", async () => {
  const s = swap(goodStore(), "/", 'href="/policies/refund-policy"', 'href="https://oakfield.loopreturns.com/"'); delete s["/policies/refund-policy"];
  assert.deepEqual(ids(await run(s)), ["refund-policy-offsite"]);
});
test("real store: bundle builders and trade listings are not priced-at-zero errors", async () => {
  const s = goodStore(); s["/products.json"] = { type: "application/json", body: JSON.stringify({ products: [product("tote"), product("b", { title: "Custom Mixed Bundle - 8 boxes", price: "0.00", images: [] }), product("f", { title: "PB Cereal Faire 1 case", images: [] })] }) };
  assert.deepEqual(ids(await run(s)), []);
});
test("real store: a small extra image ranks below a small main image", async () => {
  const s = goodStore(); s["/products.json"] = { type: "application/json", body: JSON.stringify({ products: [product("tote", { images: [{ src: "a", width: 1600, height: 1600 }, { src: "b", width: 234, height: 234 }] })] }) };
  const r = await run(s); assert.deepEqual(ids(r), ["extra-images-too-small"]); assert.equal(r.findings.find((f) => f.id === "extra-images-too-small")!.severity, "improve");
});
test("real store: the time limit can sit in the FAQ while the returns page only links there", async () => {
  const s = swap(goodStore(), "/", '/policies/refund-policy"', '/pages/returns"'); s["/"] = { body: (s["/"].body as string).replace("<footer>", '<footer><a href="/pages/faq">FAQ</a>') }; delete s["/policies/refund-policy"];
  s["/pages/returns"] = { body: shell("<h1>Returns</h1><p>We want you to love your bag. Start a return online in a few clicks and we will take care of everything else for you. See our questions page for details of how it works.</p>") };
  s["/pages/faq"] = { body: shell(`<h1>FAQ</h1><p>${long}</p>`) }; assert.deepEqual(ids(await run(s)), []);
  s["/pages/faq"] = { body: shell("<h1>FAQ</h1><p>We have made bags for 30 days in a row. Our wax is natural and our workshop is open to visitors who book ahead by phone. " + "Every bag is sewn by hand and checked twice before it leaves us. ".repeat(6) + "Do you take returns? Ask us and we will gladly talk it through with you at any time.</p>" + "<p>Other questions about bags and care. </p>".repeat(12)) };
  assert.deepEqual(ids(await run(s)), ["refund-policy-no-window"]);
});
test("real store: an unwritten Shopify policy page is not counted as a policy", async () => {
  const s = swap(goodStore(), "/", /<a href="\/policies\/shipping-policy">.*?<\/a>/, ""); s["/policies/shipping-policy"] = { body: shell("<p>NEW! Free bowl set for new subscribers.</p>") };
  assert.deepEqual(ids(await run(s)), ["shipping-policy-missing"]);
});
test("real store: sibling colours in the page data do not make a sold-out product look in stock", async () => {
  const s = goodStore(); s["/products/pouch"] = { body: shell("x", { head: ld("18.00", "OutOfStock") + ld("18.00", "InStock") }) }; assert.deepEqual(ids(await run(s)), []);
  s["/products/pouch"] = { body: shell("x", { head: ld("18.00", "InStock") }) }; assert.deepEqual(ids(await run(s)), ["stock-mismatch"]);
});
test("real store: a broken policy link is reported even when a second link works", async () => {
  const s = swap(goodStore(), "/", '<a href="/policies/terms-of-service">Terms of service</a>', '<a href="/%22/pages/terms/%22">Terms</a><a href="/policies/terms-of-service">Terms of service</a>');
  const r = await run(s); assert.deepEqual(ids(r), ["terms-policy-one-broken-link"]);
});
test("a normal bundle's photos are still checked, a trade listing's are not", async () => {
  const small = [{ src: "a", width: 300, height: 300 }], s = goodStore();
  s["/products.json"] = { type: "application/json", body: JSON.stringify({ products: [product("tote"), product("b", { title: "Barista Bundle", images: small }), product("f", { title: "Pastries 6p - Faire", images: small })] }) };
  const f = (await run(s)).findings.find((x) => x.id === "images-too-small")!; assert.equal(f.affected, 1); assert.match(f.evidence[0].detail, /Barista/);
});
test("the paid check reads later catalogue pages and stops when a store repeats itself", async () => {
  const s = goodStore(); const many = Array.from({ length: 100 }, (_, i) => product(`bag-${i}`, { title: `Canvas Bag, Number ${i}` }));
  s["/products.json"] = { type: "application/json", body: JSON.stringify({ products: many }) };
  const free = await run(s); assert.equal(free.coverage.products, 100); assert.ok(free.moreProducts); assert.ok(freeView(free).fullReportAdds); assert.ok(free.notChecked.some((n) => /after the first 100/.test(n)));
  const site = await serve(s); const deep = await scanStore(site.url, { allowTestHost: site.host, deep: true }); await site.close();
  assert.equal(deep.coverage.products, 100); assert.ok(!deep.moreProducts); assert.equal(site.hits.filter((h) => h === "/products.json").length, 2);
});
