// Reads pages in a single pass with a streaming parser and never builds a page tree.
// These pages come from strangers: a tree makes huge or deeply nested pages slow enough to hang the check.
import { Parser } from "htmlparser2";
import type { Product } from "./types.ts";

const MAX_TEXT = 300_000;
export const clean = (s: string) => s.replace(/[\u00a0\s]+/g, " ").trim();

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "iframe", "head"]);
// Everything except inline formatting gets a space around it, so menu links and buttons do not run together.
const INLINE = new Set(["span", "b", "strong", "i", "em", "u", "s", "small", "sub", "sup", "mark", "font", "abbr", "bdi", "wbr"]);
type Match = (tag: string, attrs: Record<string, string>) => boolean;

/** Visible text in one pass over the page. No tree is built, so deep nesting or huge menus cannot slow it down. */
export function visibleText(html: string, scope?: Match, skipTags?: Set<string>): string {
  const parts: string[] = [];
  let size = 0, depth = 0, skipAt = 0, scopeAt = scope ? 0 : -1, done = false;
  const parser = new Parser({
    onopentag(tag, attrs) {
      depth++;
      if (!skipAt && (SKIP.has(tag) || skipTags?.has(tag))) skipAt = depth;
      if (scopeAt === 0 && !done && scope!(tag, attrs)) scopeAt = depth;
      if (!INLINE.has(tag)) parts.push(" ");
    },
    ontext(t) {
      if (skipAt || scopeAt === 0 || done || size > MAX_TEXT) return;
      parts.push(t); size += t.length;
    },
    onclosetag(tag) {
      if (skipAt === depth) skipAt = 0;
      if (scopeAt > 0 && scopeAt === depth) { scopeAt = 0; done = true; }
      if (!INLINE.has(tag)) parts.push(" ");
      depth--;
    },
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.end(html);
  return clean(parts.join(""));
}

const hasClass = (a: Record<string, string>, c: string) => (a.class ?? "").split(/\s+/).includes(c);
const REGIONS: Match[] = [(t) => t === "main", (_, a) => a.id === "MainContent", (t) => t === "article", (_, a) => hasClass(a, "entry-content")];
const CHROME = new Set(["header", "nav", "footer", "dialog", "cart-drawer"]);
/** The text of the page itself, without its menu and footer. Takes the fullest region, because a pop-up cart or a stray banner can come first. */
export function mainText(html: string): string {
  const native = visibleText(html, (_, a) => hasClass(a, "shopify-policy__container"));
  if (native.length > 20) return native;
  const best = REGIONS.map((m) => visibleText(html, m, CHROME)).reduce((a, b) => (b.length > a.length ? b : a), "");
  return best.length >= 400 ? best : [best, visibleText(html, undefined, CHROME)].reduce((a, b) => (b.length > a.length ? b : a));
}

export interface Link { href: string; text: string }
export interface Digest { links: Link[]; raw: string[]; data: string[]; hasForm: boolean; addressText: string }
const MAX_LINKS = 5000;

export function digest(html: string, base: string): Digest {
  const d: Digest = { links: [], raw: [], data: [], hasForm: false, addressText: "" };
  let link: { href: string; label: string; text: string } | null = null;
  let form: { contact: boolean; other: boolean } | null = null;
  let data: string[] | null = null, inAddress = 0, skip = 0;
  const closeLink = () => {
    if (!link) return;
    const { href: raw, label, text } = link; link = null;
    d.raw.push(raw);
    if (!raw || raw.startsWith("#") || /^(?:javascript|data|blob):/i.test(raw)) return;
    try { d.links.push({ href: new URL(raw, base).href, text: clean(text || label) }); } catch { /* unreadable link */ }
  };
  const closeForm = () => { if (form?.contact && !form.other) d.hasForm = true; form = null; };
  const parser = new Parser({
    onopentag(tag, a) {
      if (tag === "script") data = (a.type ?? "").trim().toLowerCase() === "application/ld+json" ? [] : null;
      if (tag === "script" || tag === "style" || tag === "svg") skip++;
      if (tag === "a" && a.href !== undefined && d.raw.length < MAX_LINKS) { closeLink(); link = { href: a.href.trim().slice(0, 2000), label: a["aria-label"] ?? a.title ?? "", text: "" }; }
      if (tag === "img" && link && a.alt && !link.label) link.label = a.alt;
      if (tag === "form") { closeForm(); form = { contact: /contact/i.test(a.action ?? ""), other: false }; }
      if (tag === "textarea" && form) form.contact = true;
      if (tag === "input" && form && a.name === "form_type" && /customer|localization|product/i.test(a.value ?? "")) form.other = true;
      if (tag === "address") inAddress++;
    },
    ontext(t) {
      if (data) { data.push(t); return; }
      if (skip) return;
      if (link && link.text.length < 300) link.text += t;
      if (inAddress && d.addressText.length < 1000) d.addressText += t;
    },
    onclosetag(tag) {
      if (tag === "script" && data) { if (d.data.length < 50) d.data.push(data.join("")); data = null; }
      if ((tag === "script" || tag === "style" || tag === "svg") && skip) skip--;
      if (tag === "a") closeLink();
      if (tag === "form") closeForm();
      if (tag === "address" && inAddress) inAddress--;
    },
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.end(html);
  closeLink(); closeForm();
  return d;
}
export const links = (html: string, base: string): Link[] => digest(html, base).links;

/** Decodes the e-mail scrambling that Cloudflare adds, so a visible address is not reported as missing. */
function cloudflareEmails(html: string): string[] {
  return [...html.matchAll(/(?:data-cfemail="|\/cdn-cgi\/l\/email-protection#)([0-9a-f]{6,400})/gi)].map((m) => {
    const b = m[1].match(/../g)!.map((h) => parseInt(h, 16));
    return b.slice(1).map((x) => String.fromCharCode(x ^ b[0])).join("");
  }).filter((e) => e.includes("@"));
}

// Every repeat in these patterns has an upper limit. Without one, a hostile page can make a match take minutes.
const EMAIL = /[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}/gi;
const NOT_CONTACT = /@(?:\dx|sentry|.*\.(?:png|jpe?g|webp|gif|svg)$|example\.|domain\.|email\.com$|yourdomain|yourstore)/i;

export const emailsIn = (text: string): string[] => [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))].filter((e) => !NOT_CONTACT.test(e));

export interface Contact { emails: string[]; phones: string[]; hasForm: boolean; hasAddress: boolean; social: string[] }
export function contact(html: string, base: string): Contact {
  const d = digest(html, base);
  const text = visibleText(html);
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const h of d.raw) if (/^mailto:/i.test(h)) {
    const v = decodeURIComponentSafe(h.slice(7).split("?")[0]).trim().toLowerCase();
    if (v.includes("@")) emails.add(v);
  }
  for (const m of text.match(EMAIL) ?? []) emails.add(m.toLowerCase());
  for (const e of cloudflareEmails(html)) emails.add(e.toLowerCase());
  for (const h of d.raw) if (/^tel:/i.test(h)) { const n = h.replace(/\D/g, ""); if (n.length >= 7) phones.add(n); }
  for (const m of text.matchAll(/(?:phone|tel(?:ephone)?|call(?: us)?|whats ?app|mobile|hotline|text us)\b[^0-9+(]{0,25}(\+?\(?\d[\d\s().-]{6,18}\d)/gi)) phones.add(m[1].replace(/\D/g, ""));
  for (const m of text.matchAll(/(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g)) phones.add(m[0].replace(/\D/g, ""));

  const ld = jsonLd(html);
  const ldText = JSON.stringify(ld);
  const org = ld.filter((n) => /Organization|Store|LocalBusiness/i.test(String(n["@type"])));
  for (const o of org) {
    if (typeof o.email === "string") emails.add(o.email.replace(/^mailto:/i, "").toLowerCase());
    if (typeof o.telephone === "string" && o.telephone.replace(/\D/g, "").length >= 7) phones.add(o.telephone.replace(/\D/g, ""));
  }
  const social = d.links.map((l) => l.href).filter((h) => /^https?:\/\/(?:www\.|m\.)?(?:facebook|instagram|tiktok|x|twitter|youtube|pinterest|linkedin)\.com\/[^?#]/i.test(h) && !/\/(?:sharer|share|intent|pin\/create)/i.test(h));
  return {
    emails: [...emails].filter((e) => !NOT_CONTACT.test(e)),
    phones: [...phones],
    hasForm: d.hasForm,
    hasAddress: looksLikeAddress(text) || /"streetAddress":"[^"]{4,}/.test(ldText) || clean(d.addressText).length > 20,
    social: [...new Set(social)],
  };
}
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function looksLikeAddress(t: string): boolean {
  return /\b\d{1,5}[a-z]?,?\s+(?:[A-Z][\w.'’-]*\s+){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Way|Court|Ct|Place|Pl|Square|Sq|Highway|Hwy|Parkway|Pkwy|Terrace|Close|Crescent|Circle|Broadway|Suite|Ste|Unit)\b/.test(t)
    || /\b(?:P\.?\s?O\.?\s?Box)\s*\d+/i.test(t)
    || /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/.test(t)
    || /\b[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}\b/.test(t)
    || /\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/.test(t)
    || /\b(?:registered (?:office|address)|trade address|our address|mailing address|head office|headquarters)\b[^.]{0,20}[:\-–]?\s*[^.]{12}/i.test(t)
    || /\b[\wäöüß.-]{0,40}(?:straße|strasse|str\.|weg|platz)\s*\d{1,4}\b/i.test(t);
}

type Node = Record<string, any>;
export function jsonLd(html: string): Node[] {
  const out: Node[] = [];
  const walk = (n: any, depth = 0) => {
    if (!n || typeof n !== "object" || depth > 6) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
    if (n["@type"]) out.push(n);
    if (n["@graph"]) walk(n["@graph"], depth + 1);
    if (n.hasVariant) walk(n.hasVariant, depth + 1);
    if (n.mainEntity) walk(n.mainEntity, depth + 1);
  };
  for (const t of digest(html, "https://x.invalid/").data) try { walk(JSON.parse(t.trim())); } catch { /* broken data */ }
  return out;
}

export interface LdOffer { price: number; currency?: string; availability?: string }
export function productOffers(html: string): LdOffer[] {
  const res: LdOffer[] = [];
  for (const n of jsonLd(html).filter((x) => /(^|,)(Product|IndividualProduct)(,|$)/.test([x["@type"]].flat().join(",")))) {
    for (const o of [n.offers].flat().filter(Boolean)) {
      const list = o["@type"] === "AggregateOffer" && Array.isArray(o.offers) ? o.offers : [o];
      for (const x of list) {
        const spec = [x.priceSpecification].flat().find((p: any) => p?.price != null);
        const p = Number(String(x.price ?? x.lowPrice ?? spec?.price ?? "").replace(/,(?=\d{3})/g, ""));
        if (Number.isFinite(p) && String(x.price ?? x.lowPrice ?? spec?.price ?? "") !== "")
          res.push({ price: p, currency: x.priceCurrency ?? spec?.priceCurrency, availability: x.availability });
      }
    }
  }
  return res;
}

const money = (v: unknown): number | null => { const n = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(n) ? null : n; };

export function shopifyProducts(json: any, origin: string): Product[] {
  return (Array.isArray(json?.products) ? json.products : []).map((p: any): Product => {
    const vs: any[] = Array.isArray(p.variants) ? p.variants : [];
    // Judge the sale price on the variants that can actually be bought.
    const first = vs.find((v) => v.available) ?? vs[0] ?? {};
    return {
      title: clean(String(p.title ?? "")), url: `${origin}/products/${p.handle}`,
      description: visibleText(`<body>${p.body_html ?? ""}</body>`),
      price: money(first.price), compareAt: money(first.compare_at_price),
      prices: vs.map((v) => money(v.price)).filter((n): n is number => n !== null),
      available: vs.length ? (vs.some((v) => typeof v.available === "boolean") ? vs.some((v) => v.available) : null) : null,
      images: (p.images ?? []).map((i: any) => ({ url: String(i.src ?? ""), width: Number(i.width) || undefined, height: Number(i.height) || undefined })),
    };
  });
}

export function wooProducts(json: any): Product[] {
  return (Array.isArray(json) ? json : []).map((p: any): Product => {
    const unit = 10 ** Number(p.prices?.currency_minor_unit ?? 2);
    const m = (v: unknown) => { const n = money(v); return n === null ? null : n / unit; };
    const price = m(p.prices?.price), regular = m(p.prices?.regular_price);
    const range = p.prices?.price_range;
    return {
      title: visibleText(String(p.name ?? "")), url: String(p.permalink ?? ""),
      description: visibleText(`<body>${p.short_description ?? ""} ${p.description ?? ""}</body>`),
      price, compareAt: p.on_sale ? regular : null,
      prices: range ? [m(range.min_amount), m(range.max_amount)].filter((n): n is number => n !== null) : price === null ? [] : [price],
      available: typeof p.is_in_stock === "boolean" ? p.is_in_stock : null,
      images: (p.images ?? []).map((i: any) => ({ url: String(i.src ?? "") })),
    };
  });
}
