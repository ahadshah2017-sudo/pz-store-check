import * as cheerio from "cheerio";
import type { Product } from "./types.ts";

export const clean = (s: string) => s.replace(/[\u00a0\s]+/g, " ").trim();

/** Visible text, with a space between blocks so words never run together. */
export function visibleText(html: string, scope?: string): string {
  const $ = cheerio.load(html);
  $("script,style,noscript,template,svg,iframe").remove();
  $("br,p,div,li,h1,h2,h3,h4,h5,h6,td,th,tr,section,article,address,footer,header").append(" ");
  const el = scope ? $(scope).first() : $("body");
  return clean((el.length ? el : $.root()).text());
}

export function mainText(html: string): string {
  for (const sel of [".shopify-policy__container", "main", "#MainContent", "article", ".entry-content"]) {
    const $ = cheerio.load(html);
    if ($(sel).length) { const t = visibleText(html, sel); if (t.length > 80) return t; }
  }
  return visibleText(html);
}

export interface Link { href: string; text: string }
export function links(html: string, base: string): Link[] {
  const $ = cheerio.load(html);
  const out: Link[] = [];
  $("a[href]").each((_, a) => {
    const raw = ($(a).attr("href") ?? "").trim();
    if (!raw || raw.startsWith("#") || /^(javascript|data|blob):/i.test(raw)) return;
    try { out.push({ href: new URL(raw, base).href, text: clean($(a).text() || $(a).attr("aria-label") || $(a).attr("title") || "") }); } catch { /* unreadable link */ }
  });
  return out;
}

/** Decodes the e-mail scrambling that Cloudflare adds, so a visible address is not reported as missing. */
function cloudflareEmails(html: string): string[] {
  return [...html.matchAll(/(?:data-cfemail="|\/cdn-cgi\/l\/email-protection#)([0-9a-f]{6,})/gi)].map((m) => {
    const b = m[1].match(/../g)!.map((h) => parseInt(h, 16));
    return b.slice(1).map((x) => String.fromCharCode(x ^ b[0])).join("");
  }).filter((e) => e.includes("@"));
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const NOT_CONTACT = /@(?:\dx|sentry|.*\.(?:png|jpe?g|webp|gif|svg)$|example\.|domain\.|email\.com$|yourdomain|yourstore)/i;

export interface Contact { emails: string[]; phones: string[]; hasForm: boolean; hasAddress: boolean; social: string[] }
export function contact(html: string, base: string): Contact {
  const $ = cheerio.load(html);
  const text = visibleText(html);
  const emails = new Set<string>();
  const phones = new Set<string>();
  $("a[href^='mailto:' i]").each((_, a) => {
    const v = decodeURIComponentSafe(($(a).attr("href") ?? "").slice(7).split("?")[0]).trim().toLowerCase();
    if (v.includes("@")) emails.add(v);
  });
  for (const m of text.match(EMAIL) ?? []) emails.add(m.toLowerCase());
  for (const e of cloudflareEmails(html)) emails.add(e.toLowerCase());
  $("a[href^='tel:' i]").each((_, a) => { const d = ($(a).attr("href") ?? "").replace(/\D/g, ""); if (d.length >= 7) phones.add(d); });
  for (const m of text.matchAll(/(?:phone|tel(?:ephone)?|call(?: us)?|whats ?app|mobile|hotline|text us)\b[^0-9+(]{0,25}(\+?\(?\d[\d\s().-]{6,18}\d)/gi)) phones.add(m[1].replace(/\D/g, ""));
  for (const m of text.matchAll(/(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g)) phones.add(m[0].replace(/\D/g, ""));

  const ld = jsonLd(html);
  const ldText = JSON.stringify(ld);
  const org = ld.filter((n) => /Organization|Store|LocalBusiness/i.test(String(n["@type"])));
  for (const o of org) {
    if (typeof o.email === "string") emails.add(o.email.replace(/^mailto:/i, "").toLowerCase());
    if (typeof o.telephone === "string" && o.telephone.replace(/\D/g, "").length >= 7) phones.add(o.telephone.replace(/\D/g, ""));
  }
  const social = links(html, base).map((l) => l.href).filter((h) => /^https?:\/\/(?:www\.|m\.)?(?:facebook|instagram|tiktok|x|twitter|youtube|pinterest|linkedin)\.com\/[^?#]/i.test(h) && !/\/(?:sharer|share|intent|pin\/create)/i.test(h));
  return {
    emails: [...emails].filter((e) => !NOT_CONTACT.test(e)),
    phones: [...phones],
    hasForm: $("form").toArray().some((f) => $(f).find("textarea").length > 0 || /contact/i.test($(f).attr("action") ?? "") && !/customer/i.test($(f).find("input[name=form_type]").attr("value") ?? "")),
    hasAddress: looksLikeAddress(text) || /"streetAddress":"[^"]{4,}/.test(ldText) || clean($("address").text()).length > 20,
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
    || /\b(?:registered (?:office|address)|trade address|our address|mailing address|head office|headquarters)\b[^.]{0,20}[:\-–]?\s*[^.]{12,}/i.test(t)
    || /\b[\wäöüß.-]*(?:straße|strasse|str\.|weg|platz)\s*\d{1,4}\b/i.test(t);
}

type Node = Record<string, any>;
export function jsonLd(html: string): Node[] {
  const $ = cheerio.load(html);
  const out: Node[] = [];
  const walk = (n: any, depth = 0) => {
    if (!n || typeof n !== "object" || depth > 6) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
    if (n["@type"]) out.push(n);
    if (n["@graph"]) walk(n["@graph"], depth + 1);
    if (n.hasVariant) walk(n.hasVariant, depth + 1);
    if (n.mainEntity) walk(n.mainEntity, depth + 1);
  };
  $("script[type='application/ld+json']").each((_, s) => { try { walk(JSON.parse($(s).text().trim())); } catch { /* broken data */ } });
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
      title: clean(cheerio.load(String(p.name ?? "")).text()), url: String(p.permalink ?? ""),
      description: visibleText(`<body>${p.short_description ?? ""} ${p.description ?? ""}</body>`),
      price, compareAt: p.on_sale ? regular : null,
      prices: range ? [m(range.min_amount), m(range.max_amount)].filter((n): n is number => n !== null) : price === null ? [] : [price],
      available: typeof p.is_in_stock === "boolean" ? p.is_in_stock : null,
      images: (p.images ?? []).map((i: any) => ({ url: String(i.src ?? "") })),
    };
  });
}
