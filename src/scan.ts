import { imageSize } from "image-size";
import { safeFetch, normaliseStoreUrl, BlockedUrlError, type FetchOptions, type FetchResult } from "./safe-fetch.ts";
import * as X from "./extract.ts";
import * as R from "./rules.ts";
import type { Finding, Page, Product, ScanResult } from "./types.ts";

/** deep: the paid report, which reads the whole catalogue up to PRODUCT_LIMIT and more product pages. */
export const PRODUCT_LIMIT = 1000;
export interface ScanOptions { deep?: boolean; budgetMs?: number; allowTestHost?: string }

const KINDS: [string, RegExp, RegExp][] = [
  // kind, words in the address, words in the link text
  ["refund", /(?:refund|return)s?(?:[-_/]|$|\?)|returns?-?(?:and|&)?-?(?:refunds?|exchanges?)|widerruf|retour|devolu/i, /\b(?:returns?|refunds?|exchanges?)\b|widerruf|retours?|devoluciones/i],
  ["shipping", /shipping|deliver(?:y|ies)|versand|livraison|envios?/i, /\b(?:shipping|delivery|postage)\b|versand|livraison|env[ií]os?/i],
  ["privacy", /privacy|datenschutz|confidentialit|privacidad/i, /\bprivacy\b|datenschutz|confidentialit|privacidad/i],
  ["terms", /terms(?:-|_|\/|$)|conditions|tos(?:\/|$)|agb(?:\/|$)|cgv/i, /\bterms\b|\bconditions\b|\bAGB\b|\bCGV\b/i],
  ["contact", /contact(?:-|_|\/|$)|contact-?us|kontakt|contacto/i, /\bcontact\b|get in touch|kontakt|contacto/i],
];
const SHOPIFY_PATHS: Record<string, string[]> = {
  refund: ["/policies/refund-policy"], shipping: ["/policies/shipping-policy"], privacy: ["/policies/privacy-policy"],
  terms: ["/policies/terms-of-service"], contact: ["/pages/contact", "/policies/contact-information"],
};
const COMMON_PATHS: Record<string, string[]> = {
  refund: ["/refund_returns/", "/returns/", "/refund-policy/"], shipping: ["/shipping/", "/shipping-policy/"],
  privacy: ["/privacy-policy/"], terms: ["/terms-and-conditions/", "/terms/"], contact: ["/contact/", "/contact-us/"],
};

async function pool<T, U>(items: T[], size: number, fn: (t: T) => Promise<U>): Promise<U[]> {
  const out: U[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const n = i++; out[n] = await fn(items[n]); } }));
  return out;
}

const looksBlocked = (r: FetchResult) =>
  /just a moment|attention required|checking your browser|verify you are human|access denied|request unsuccessful/i.test(r.text.slice(0, 6000)) && X.visibleText(r.text).length < 1500
  || Boolean(r.headers["cf-mitigated"]);

export async function scanStore(input: string, options: ScanOptions = {}): Promise<ScanResult> {
  try { return await runScan(input, options); }
  catch (e) {
    // Thrown when a page is nested thousands of levels deep.
    if (!(e instanceof RangeError)) throw e;
    return { store: normaliseStoreUrlSafe(input), platform: "other", checkedAt: new Date().toISOString(), seconds: 0, status: "could_not_check", reasonCode: "page_too_complex", reason: "The store's pages are built in a way our check cannot read.", counts: { problem: 0, improve: 0, confirm: 0 }, findings: [], passed: [], notChecked: [], coverage: { pages: 0, products: 0, images: 0 } };
  }
}
const normaliseStoreUrlSafe = (s: string) => { try { return normaliseStoreUrl(s).host; } catch { return ""; } };

async function runScan(input: string, options: ScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const deadline = started + (options.budgetMs ?? 25_000);
  const test = options.allowTestHost;
  const origin0 = test ? new URL(input) : normaliseStoreUrl(input);
  const fo: FetchOptions = { deadline, allowTestHost: test };
  const result: ScanResult = {
    store: origin0.host, platform: "other", checkedAt: new Date().toISOString(), seconds: 0, status: "completed",
    counts: { problem: 0, improve: 0, confirm: 0 }, findings: [], passed: [], notChecked: [], coverage: { pages: 0, products: 0, images: 0 },
  };
  const stop = (reasonCode: string, reason: string): ScanResult => ({ ...result, status: "could_not_check", reasonCode, reason, seconds: Math.round((Date.now() - started) / 100) / 10 });
  const get = async (u: string, o: FetchOptions = {}): Promise<FetchResult | null> => { try { return await safeFetch(u, { ...fo, ...o }); } catch { return null; } };

  // ---- Home page ----
  let home: FetchResult;
  try { home = await safeFetch(origin0, fo); }
  catch (e) {
    if (e instanceof BlockedUrlError) return stop("address_not_allowed", e.message);
    const code = String((e as any)?.code ?? "");
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return stop("not_found", "We could not find a website at that address.");
    if (/CERT|SSL|TLS|ALTNAME/i.test(code)) return stop("bad_certificate", "The store's security certificate is not valid, so shoppers may see a warning instead of your store.");
    return stop("no_answer", "The store did not answer in time. Try again in a few minutes.");
  }
  const homeUrl = home.url, origin = new URL(homeUrl).origin;
  result.store = new URL(homeUrl).host;
  if (looksBlocked(home) || home.status === 403 || home.status === 429) return stop("blocked", "The store's security settings blocked our check, so we cannot judge it.");
  if (home.status >= 400) return stop("store_error", `The home page answers with error ${home.status}.`);
  const html = home.text;
  if (/\/password\/?(?:$|\?)/.test(homeUrl) || /<form[^>]{1,400}action="\/password"/i.test(html) && X.links(html, homeUrl).length < 15)
    return stop("password_page", "The store is behind a password page, so Google and shoppers cannot see it either.");

  if (/cdn\.shopify\.com|Shopify\.(?:theme|shop)|\/cdn\/shop\//.test(html) || home.headers["x-shopid"] || /shopify/i.test(home.headers["powered-by"] ?? "")) result.platform = "shopify";
  else if (/\/plugins\/woocommerce\/|woocommerce-(?:page|no-js)|wc-block/i.test(html)) result.platform = "woocommerce";

  const homeText = X.visibleText(html);
  const homeLinks = X.links(html, homeUrl);
  const lang = (/<html[^>]{0,600}\blang=["']?([a-z]{2})/i.exec(html)?.[1] ?? "en").toLowerCase();
  const english = lang === "en";
  if (!english) result.notChecked.push("The wording of your policies, because this version reads English only.");
  // A page with little text and few links is probably drawn by JavaScript.
  let reliable = homeText.length > 400 && homeLinks.length >= 8;

  // ---- Policy and contact pages ----
  const site = (h: string) => h.replace(/^www\./, "");
  const pages: Page[] = [{ kind: "home", url: homeUrl, status: 200, text: homeText, html, linked: true }];
  let missedPages = 0;
  // Returns portals and help desks often live on another address.
  const offsite: Record<string, string> = {};
  const rootOf = site(new URL(origin).host).split(".").slice(-2).join(".");
  for (const l of homeLinks) {
    const u = new URL(l.href);
    if (!/^https?:$/.test(u.protocol) || l.text.length > 60 || (site(u.host) === site(new URL(origin).host))) continue;
    for (const [kind, , inText] of KINDS) if (kind !== "contact" && inText.test(l.text) && (u.host.endsWith(rootOf) || /return|loop|narvar|gorgias|zendesk|help|support|aftership|happyreturns|reshop|corso/i.test(u.host))) offsite[kind] ??= l.href;
  }
  await pool(KINDS, 5, async ([kind, inPath, inText]) => {
    const local = homeLinks.filter((l) => { const u = new URL(l.href); return site(u.host) === site(new URL(origin).host) && !/\/(?:products?|collections?|cart|account)\//i.test(u.pathname) && (!/\/blogs?\//i.test(u.pathname) || (inText.test(l.text) && l.text.length < 30)); });
    const score = (l: X.Link) => (inPath.test(new URL(l.href).pathname) ? 2 : 0) + (inText.test(l.text) && l.text.length < 60 ? 2 : 0) + (/polic(?:y|ies)/i.test(l.href + l.text) ? 1 : 0);
    const linked = local.map((l) => ({ l, s: score(l) })).filter((x) => x.s >= 2).sort((a, b) => b.s - a.s);
    const tried = new Set<string>();
    for (const { l } of linked.slice(0, 2)) {
      const u = l.href.split("#")[0];
      if (tried.has(u)) continue;
      tried.add(u);
      const r = await get(u);
      if (!r || r.status === 403 || r.status === 429 || r.status >= 500 || looksBlocked(r)) { missedPages++; continue; }
      const text = r.status === 200 ? X.mainText(r.text) : "";
      pages.push({ kind, url: r.url, status: r.status, text, html: r.text, linked: true, native: /shopify-policy__container/.test(r.text) });
      if (r.status === 200 && (text.length >= 150 || kind === "contact")) return;
    }
    // Not linked. Look at the usual address so "missing" and "hard to find" are told apart.
    const guesses = result.platform === "shopify" ? SHOPIFY_PATHS[kind] : COMMON_PATHS[kind];
    for (const p of guesses) {
      if (tried.has(origin + p)) continue;
      const r = await get(origin + p, { timeoutMs: 5000 });
      if (!r) { missedPages++; continue; }
      if (r.status === 200 && new URL(r.url).pathname.replace(/\/$/, "").endsWith(p.replace(/\/$/, "").split("/").pop()!)) {
        const native = /shopify-policy__container/.test(r.text);
        // Shopify answers this address even when the policy was never written.
        if (p.startsWith("/policies/") && !native) continue;
        const text = X.mainText(r.text);
        if (text.length < 30) continue;
        const thin = pages.find((x) => x.kind === kind && x.status === 200);
        // The linked page was nearly empty. Judge the fuller copy, and keep the credit for having a link.
        if (thin && text.length > thin.text.length) Object.assign(thin, { url: r.url, text, html: r.text, native: true });
        else if (!thin) pages.push({ kind, url: r.url, status: 200, text, html: r.text, linked: false, native: true });
        return;
      }
      if (r.status === 403 || r.status === 429 || r.status >= 500) missedPages++;
    }
  });
  // The linked page may give no time limit while Shopify's own copy does.
  if (result.platform === "shopify") await pool(["refund", "shipping"], 2, async (kind) => {
    const have = pages.filter((p) => p.kind === kind && p.status === 200);
    if (!have.length || have.some((p) => p.native) || have.some((p) => R.hasWindow(p.text))) return;
    const r = await get(origin + SHOPIFY_PATHS[kind][0], { timeoutMs: 5000 });
    if (r?.status === 200 && /shopify-policy__container/.test(r.text)) pages.push({ kind, url: r.url, status: 200, text: X.mainText(r.text), html: r.text, linked: true, native: true });
  });
  // A help or FAQ page can hold terms that have no page of their own.
  if (["refund", "shipping"].some((k) => !pages.some((p) => p.kind === k && p.status === 200 && p.linked && R.hasWindow(p.text)))) {
    const help = homeLinks.filter((l) => site(new URL(l.href).host) === site(new URL(origin).host) && (/\/(?:faqs?|help|support|customer-(?:service|care)|frequently-asked)/i.test(new URL(l.href).pathname) || /^(?:faqs?|help(?: cent(?:er|re))?|support|customer (?:service|care)|frequently asked questions.*)$/i.test(l.text)));
    for (const u of [...new Set(help.map((l) => l.href.split("#")[0]))].slice(0, 2)) {
      const r = await get(u, { timeoutMs: 5000 });
      if (r?.status === 200) pages.push({ kind: "help", url: r.url, status: 200, text: X.mainText(r.text), html: r.text, linked: true });
    }
  }
  if (missedPages > 0) { reliable = false; result.notChecked.push("Some policy or contact pages did not load, so a page we call missing may exist."); }

  // ---- Products ----
  const products: Product[] = [];
  const deep = Boolean(options.deep), per = 100, seen = new Set<string>();
  let morePossible = false;
  if (result.platform !== "other") for (let page = 1; page <= (deep ? PRODUCT_LIMIT / per : 1); page++) {
    const url = result.platform === "shopify" ? `${origin}/products.json?limit=${per}&page=${page}` : `${origin}/wp-json/wc/store/v1/products?per_page=${per}&page=${page}`;
    const r = await get(url, { accept: "application/json", maxBytes: 6_000_000, timeoutMs: 10_000 });
    let batch: Product[] = [], full = false;
    if (r?.status === 200 && !r.truncated) try {
      const data = JSON.parse(r.text);
      batch = result.platform === "shopify" ? X.shopifyProducts(data, origin) : X.wooProducts(data);
      full = (Array.isArray(data) ? data : data?.products ?? []).length >= per;
    } catch { /* not JSON */ }
    else if (page > 1 && r?.status !== 400) morePossible = true; // a later page failed, so say the list may be incomplete
    // A store that ignores the page number would send the same products again.
    const fresh = batch.filter((p) => !seen.has(p.url)); fresh.forEach((p) => seen.add(p.url)); products.push(...fresh);
    if (!full || !fresh.length) break;
    if (page === (deep ? PRODUCT_LIMIT / per : 1)) morePossible = true;
  }
  result.deep = deep; result.moreProducts = morePossible;
  if (!products.length) result.notChecked.push(result.platform === "other" ? "Your products. This version reads Shopify and WooCommerce catalogues." : "Your products, because the store's public catalogue did not open.");

  if (morePossible) result.notChecked.push(`Products after the first ${products.length.toLocaleString("en-US")}.`);

  // Shopify gives image sizes. For other stores, read just enough of a sample of files to learn theirs.
  const noSize = products.flatMap((p) => p.images.slice(0, 1)).filter((i) => !i.width && /^https?:/.test(i.url)), unsized = noSize.slice(0, deep ? 200 : 24);
  if (noSize.length > unsized.length) result.notChecked.push(`The photo size of ${noSize.length - unsized.length} products.`);
  await pool(unsized, deep ? 10 : 6, async (img) => {
    const r = await get(img.url, { accept: "image/*", range: "bytes=0-65535", maxBytes: 65_536, timeoutMs: 5000 });
    if (r && (r.status === 200 || r.status === 206)) try { const d = imageSize(r.body); img.width = d.width; img.height = d.height; } catch { /* unknown format */ }
  });

  // ---- A few product pages ----
  const candidates = products.filter((p) => p.url && p.price);
  const sample = [...new Set([candidates[0], candidates[Math.floor(candidates.length / 2)], candidates.at(-1), candidates.find((p) => p.compareAt), candidates.find((p) => p.available === false), ...(deep ? candidates.filter((_, i) => i % Math.max(1, Math.floor(candidates.length / 10)) === 0) : [])])].filter((p): p is Product => Boolean(p)).slice(0, deep ? 15 : 5);
  const offers: R.PageOffer[] = [];
  await pool(sample, 3, async (product) => {
    const r = await get(product.url);
    if (!r || r.status !== 200) return;
    pages.push({ kind: "product", url: r.url, status: 200, text: X.visibleText(r.text), html: r.text, linked: true });
    // Stores can show a converted currency by visitor location. Only compare like with like.
    const rate = /Shopify\.currency\s*=\s*\{[^}]{0,200}"rate"\s{0,3}:\s{0,3}"?([\d.]+)/.exec(r.text)?.[1];
    const comparable = result.platform === "shopify" ? rate !== undefined && Number(rate) === 1 : false;
    offers.push({ product, url: product.url, offers: X.productOffers(r.text), comparable });
  });
  if (offers.length && !offers.some((o) => o.comparable)) result.notChecked.push("Whether prices in your page data match your store, because prices were shown in a converted or unknown currency.");

  // ---- Judge ----
  const contactPages = pages.filter((p) => p.status === 200 && p.kind !== "product").map((p) => ({ url: p.url, contact: X.contact(p.html, p.url) }));
  const merged: X.Contact = {
    emails: [...new Set(contactPages.flatMap((c) => c.contact.emails))], phones: [...new Set(contactPages.flatMap((c) => c.contact.phones))],
    hasForm: pages.some((p, i) => p.kind === "contact" && p.status === 200 && X.contact(p.html, p.url).hasForm), hasAddress: contactPages.some((c) => c.contact.hasAddress),
    social: [...new Set(contactPages.flatMap((c) => c.contact.social))],
  };
  const page = (k: string) => pages.find((p) => p.kind === k && p.status === 200);
  const social = contactPages.flatMap((c) => c.contact.social.map((href) => ({ url: c.url, href })));
  const groups: [string, Finding[]][] = [
    ["Secure connection", R.httpsFinding(homeUrl)],
    ["Policies are published and linked", R.policyFindings(pages, homeUrl, reliable, offsite)],
    ...(english && page("refund") ? [["Return policy gives clear terms", R.returnContentFindings(page("refund"), english, pages.filter((p) => ["refund", "help"].includes(p.kind)), Boolean(offsite.refund))] as [string, Finding[]], ["Return promises match the policy", R.returnPromiseFindings(pages)] as [string, Finding[]]] : []),
    ...(english && page("shipping") ? [["Shipping policy gives delivery times", R.shippingContentFindings(page("shipping"), english, pages.filter((p) => ["shipping", "help"].includes(p.kind)))] as [string, Finding[]]] : []),
    ["Contact details", R.contactFindings(merged, homeUrl, page("contact"), reliable)],
    ["One business identity", R.emailConflictFindings(pages.filter((p) => p.status === 200 && p.kind !== "home" && p.kind !== "product").map((p) => ({ url: p.url, emails: X.emailsIn(p.text) })), new URL(origin).host)],
    ["No unfinished text", R.placeholderFindings(pages)],
    ["Social links", R.defaultSocialFindings([...new Map(social.map((s) => [s.href, s])).values()])],
    ...(products.length ? [["Product images", R.imageFindings(products)], ["Product titles", R.titleFindings(products)], ["Prices", R.priceFindings(products)]] as [string, Finding[]][] : []),
    ...(offers.length ? [["Product page data", R.offerFindings(offers)]] as [string, Finding[]][] : []),
  ];
  const rank = { problem: 0, improve: 1, confirm: 2 };
  result.findings = groups.flatMap((g) => g[1]).sort((a, b) => rank[a.severity] - rank[b.severity] || Number(b.basis === "google_rule") - Number(a.basis === "google_rule"));
  result.passed = groups.filter((g) => !g[1].length).map((g) => g[0]);
  for (const f of result.findings) result.counts[f.severity]++;
  if (!reliable && !missedPages) result.notChecked.push("This store draws its pages with JavaScript, so some text may be hidden from our check.");
  if (process.env.SCAN_DEBUG) (result as any).debug = {
    links: homeLinks.filter((l) => /return|refund|ship|deliver|terms|privacy|polic|faq|help|support|contact/i.test(l.text + l.href)).map((l) => `${l.text.slice(0, 40)} -> ${l.href.slice(0, 110)}`).filter((x, i, a) => a.indexOf(x) === i).slice(0, 14), homeLinks: homeLinks.length, homeText: homeText.length,
    pages: pages.map((p) => `${p.kind}${p.linked ? "" : "*"} ${p.status} ${p.text.length} ${p.url.slice(0, 100)}`), shipping: page("shipping")?.text.slice(0, 260), refund: page("refund")?.text.slice(0, 160),
    offers: offers.map((o) => `${o.product.title.slice(0, 40)} store:${o.product.available}/${o.product.price} data:${o.offers.slice(0, 4).map((x) => `${x.price}/${String(x.availability).split("/").pop()}`).join(",")}${o.comparable ? "" : " (not compared)"}`),
  };
  result.coverage = { pages: pages.filter((p) => p.status === 200).length, products: products.length, images: products.reduce((n, p) => n + p.images.filter((i) => i.width).length, 0) };
  result.seconds = Math.round((Date.now() - started) / 100) / 10;
  return result;
}

/** What a free visitor may see: the counts, the three most serious findings and up to three examples of each. */
export function freeView(r: ScanResult) {
  const { findings, ...rest } = r;
  const shown = findings.slice(0, 3).map((f) => ({ ...f, evidence: f.evidence.slice(0, 3), moreEvidence: Math.max(0, f.evidence.length - 3) }));
  const hidden = findings.slice(3).map((f) => ({ severity: f.severity }));
  const small = findings.find((f) => f.id === "images-too-small");
  // Never sell a report that adds nothing to the free check.
  return { ...rest, findings: shown, hidden, smallPhotos: small?.affected ?? 0, fullReportAdds: hidden.length > 0 || Boolean(r.moreProducts) || shown.some((f) => f.moreEvidence > 0) };
}
