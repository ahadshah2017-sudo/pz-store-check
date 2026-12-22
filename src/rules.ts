import type { Contact } from "./extract.ts";
import type { Evidence, Finding, Page, Product } from "./types.ts";

const G = {
  misrep: { label: "Google: Misrepresentation", url: "https://support.google.com/merchants/answer/6150127" },
  returns: { label: "Google: Missing return and refund policy", url: "https://support.google.com/merchants/answer/11197424" },
  contact: { label: "Google: Missing contact information", url: "https://support.google.com/merchants/answer/12472091" },
  editorial: { label: "Google: Editorial and professional requirements", url: "https://support.google.com/merchants/answer/6150244" },
  spec: { label: "Google: Product data specification", url: "https://support.google.com/merchants/answer/7052112" },
};

const quote = (text: string, at: number, len: number) => {
  const s = Math.max(0, at - 40), e = Math.min(text.length, at + len + 40);
  return `${s ? "…" : ""}${text.slice(s, e).trim()}${e < text.length ? "…" : ""}`;
};

// ---------- Policies ----------
export type PolicyKind = "refund" | "shipping" | "privacy" | "terms";
const POLICY: Record<PolicyKind, { name: string; your?: string; source: Finding["source"]; why: string; fix: string; severity: Finding["severity"] }> = {
  refund: { name: "return and refund policy", source: G.returns, severity: "problem", why: "Google expects shoppers to find how returns and refunds work, including the time limit, before they buy.", fix: "Publish a return and refund policy and link it in your footer. If you do not accept returns, say so plainly." },
  shipping: { name: "shipping policy", source: G.misrep, severity: "problem", why: "Google lists missing shipping information as something a store must not leave out.", fix: "Publish a shipping policy with delivery times and costs, and link it in your footer." },
  privacy: { name: "privacy policy", source: undefined, severity: "improve", why: "Shoppers and ad platforms expect to see how you handle personal data.", fix: "Publish a privacy policy and link it in your footer." },
  terms: { name: "terms of service", source: G.misrep, severity: "improve", why: "Google lists missing terms and conditions as information a store must not leave out.", fix: "Publish your terms of service and link them in your footer." },
};

/** `reliable` is false when the page needs JavaScript or part of the store did not load: absence is then not proof. */
export function policyFindings(pages: Page[], home: string, reliable: boolean, offsite: Partial<Record<string, string>> = {}): Finding[] {
  const out: Finding[] = [];
  for (const kind of Object.keys(POLICY) as PolicyKind[]) {
    const p = POLICY[kind];
    const found = pages.filter((x) => x.kind === kind);
    const live = found.find((x) => x.status === 200 && x.text.length > 0);
    const broken = found.find((x) => x.linked && (x.status === 404 || x.status === 410));
    const base = { why: p.why, basis: p.source ? "google_rule" as const : "good_practice" as const, source: p.source };
    if (!live && broken) {
      out.push({ ...base, id: `${kind}-policy-broken`, severity: "problem", title: `The link to your ${p.name} is broken`, fix: `Restore the page or correct the link. ${p.fix}`, evidence: [{ url: broken.url, detail: `The page answers with error ${broken.status}.` }] });
    } else if (!live && offsite[kind]) {
      // For example a returns portal on another address. Shoppers can reach it, but we cannot judge it.
      out.push({ ...base, id: `${kind}-policy-offsite`, severity: "confirm", title: `Your ${p.name} seems to be on another website`, fix: "Check that the linked page states your full terms. A copy on your own store is easier for Google to confirm.", evidence: [{ url: offsite[kind]!, detail: "Linked from your home page." }] });
    } else if (!live && !found.length && helpMention(pages, kind)) {
      const h = helpMention(pages, kind)!;
      out.push({ ...base, id: `${kind}-policy-in-help`, severity: "confirm", title: `Your ${p.name} appears only inside a help page`, fix: `Give it a page of its own and link it in your footer.`, evidence: [h] });
    } else if (!live && !found.length) {
      out.push({ ...base, id: `${kind}-policy-missing`, severity: reliable ? p.severity : "confirm", title: `We could not find your ${p.name}`, fix: p.fix, evidence: [{ url: home, detail: "No link on the home page and nothing at the usual addresses." }] });
    } else if (live && broken) {
      out.push({ ...base, id: `${kind}-policy-one-broken-link`, severity: "improve", title: `One of the links to your ${p.name} is broken`, why: "Google asks that links on your store work. The policy itself was found elsewhere.", fix: "Correct the address of the link below.", evidence: [{ url: broken.url, detail: `This home page link answers with error ${broken.status}.` }], basis: "google_rule", source: G.editorial });
    } else if (live && !live.linked && !offsite[kind]) {
      out.push({ ...base, id: `${kind}-policy-unlinked`, severity: kind === "refund" && reliable && !offsite[kind] && !pages.some((x) => x.kind === "help") ? "problem" : "confirm", title: `Your ${p.name} is not linked from the home page`, fix: `Add a link to it in your footer so shoppers can find it from every page.`, evidence: [{ url: live.url, detail: "The page exists, but no home page link leads to it." }] });
    }
  }
  return out;
}

const HELP: Partial<Record<PolicyKind, RegExp>> = { refund: /\b(?:returns?|refunds?|exchanges?)\b/i, shipping: /\b(?:ship(?:s|ping)?|deliver(?:y|ed)?)\b/i };
function helpMention(pages: Page[], kind: PolicyKind): Evidence | null {
  const re = HELP[kind];
  if (re) for (const p of pages) if (p.kind === "help" && p.status === 200) { const m = re.exec(p.text); if (m) return { url: p.url, detail: `“${quote(p.text, m.index, m[0].length)}”` }; }
  return null;
}

const NUM = "(?:\\d{1,3}|seven|ten|fourteen|fifteen|twenty|thirty|forty-five|sixty|ninety)";
const WINDOW = new RegExp(`\\b${NUM}(?:\\s*\\(\\d{1,3}\\))?[\\s-]*(?:calendar |business |working )?(?:days?|weeks?|months?|hours?)\\b`, "i");
export const hasWindow = (t: string) => WINDOW.test(t) || NO_RETURNS.test(t);
const NO_RETURNS = /\b(?:all sales (?:are |is )?final|no returns|(?:do not|don['’]t|does not|cannot|can['’]t|unable to) (?:currently )?(?:offer|accept|provide|allow)[^.]{0,30}(?:returns?|refunds?)|returns? (?:are )?not accepted|non[- ]?refundable)\b/i;

/** Judges every page that carries the return terms together: a store may explain them on its own page, in the Shopify policy and in an FAQ. */
export function returnContentFindings(page: Page | undefined, english: boolean, others: Page[] = [], offsite = false): Finding[] {
  if (!page || page.status !== 200 || !english) return [];
  if (others.some((p) => { const at = p.text.search(/\b(?:returns?|refunds?)\b/i); return p.status === 200 && (p.kind === "refund" || at >= 0) && p.text.length >= 150 && returnTermsNear(p.text); })) return [];
  const t = page.text;
  if (t.length < 150 && (!page.native || offsite)) return [{ id: "refund-policy-unreadable", severity: "confirm", title: "We could read very little of your return policy", why: "The full terms may sit on another website, or load in a way that is hard for Google to read too.", fix: "Check that the page below states the full policy as normal text.", evidence: [{ url: page.url, detail: `We could read only ${t.length} characters.` }], basis: "google_rule", source: G.returns }];
  if (t.length < 150) return [{ id: "refund-policy-thin", severity: "problem", title: "Your return and refund policy is almost empty", why: POLICY.refund.why, fix: "State the time limit, the condition items must be in, how to start a return, who pays return postage and when refunds arrive.", evidence: [{ url: page.url, detail: `The page has only ${t.length} characters of text: “${t.slice(0, 100)}”` }], basis: "google_rule", source: G.returns }];
  if (!WINDOW.test(t) && !NO_RETURNS.test(t)) return [{ id: "refund-policy-no-window", severity: "problem", title: "Your return policy does not give a time limit", why: "Google asks for the return window as part of a clear policy.", fix: "Add the exact number of days, and say when the count starts. Delivery date is the safest starting point.", evidence: [{ url: page.url, detail: "No number of days, weeks or months appears on the page." }], basis: "google_rule", source: G.returns }];
  return [];
}

/** True when a time limit, or a plain refusal, appears close to words about returns. */
function returnTermsNear(t: string): boolean {
  if (NO_RETURNS.test(t)) return true;
  for (const m of t.matchAll(/\b(?:returns?|returned|refunds?|exchanges?)\b/gi)) if (WINDOW.test(t.slice(Math.max(0, m.index - 160), m.index + 200))) return true;
  return false;
}

export function shippingContentFindings(page: Page | undefined, english: boolean, others: Page[] = []): Finding[] {
  if (!page || page.status !== 200 || !english || page.text.length < 60) return [];
  if (others.some((p) => p.status === 200 && (p.kind === "shipping" || /\b(?:shipping|delivery)\b/i.test(p.text)) && [...p.text.matchAll(/\b(?:ship(?:s|ped|ping)?|deliver(?:y|ed|s)?|arrives?)\b/gi)].slice(0, 400).some((m) => WINDOW.test(p.text.slice(Math.max(0, m.index - 120), m.index + 160))))) return [];
  if (WINDOW.test(page.text) || /\b(?:same|next)[- ]day\b|\b\d+\s*(?:-|–|to)\s*\d+\s*(?:business |working )?days\b/i.test(page.text)) return [];
  return [{ id: "shipping-policy-no-time", severity: "improve", title: "Your shipping policy does not say how long delivery takes", why: "Google asks for specific delivery timeframes.", fix: "Add processing time and delivery time for each region you ship to.", evidence: [{ url: page.url, detail: "No delivery time appears on the page." }], basis: "google_rule", source: G.contact }];
}

/** Compares "30-day returns" style promises around the store with the policy itself. */
export function returnPromiseFindings(pages: Page[]): Finding[] {
  const policy = pages.find((p) => p.kind === "refund" && p.status === 200);
  if (!policy) return [];
  const days = (t: string) => {
    const r = new Map<number, string>();
    const patterns = [
      /\b(\d{1,3})[\s-]*days?\s+(?:free\s+|easy\s+|hassle[- ]free\s+|no[- ]hassle\s+)?(?:returns?|refunds?|money[- ]back|return (?:policy|window)|exchanges?)\b/gi,
      /\b(?:returns?|refunds?|money[- ]back)(?: guarantee)?(?: accepted)? (?:within|for|up to) (\d{1,3}) days?\b/gi,
    ];
    for (const re of patterns) for (const m of t.matchAll(re)) if (!r.has(+m[1])) r.set(+m[1], quote(t, m.index, m[0].length));
    return r;
  };
  const inPolicy = new Set([...policy.text.matchAll(/\b(\d{1,3})(?:\s*\(\d{1,3}\))?[\s-]*(?:calendar |business )?days?\b/gi)].map((m) => +m[1]));
  if (!inPolicy.size) return [];
  const clash: Evidence[] = [];
  for (const p of pages) if (p.kind === "home" || p.kind === "product") for (const [n, q] of days(p.text)) if (!inPolicy.has(n)) clash.push({ url: p.url, detail: `Promises ${n} days: “${q}”` });
  if (!clash.length) return [];
  return [{ id: "return-window-conflict", severity: "problem", title: "Your store promises a different return window from your policy", why: "Conflicting terms look misleading, and Google asks for clear, consistent return rules.", fix: "Pick one return window and use the same number on every page.", evidence: [...clash.slice(0, 3), { url: policy.url, detail: `The policy mentions ${[...inPolicy].sort((a, b) => a - b).join(", ")} days.` }], basis: "google_rule", source: G.misrep }];
}

// ---------- Contact ----------
export function contactFindings(c: Contact, home: string, contactPage: Page | undefined, reliable: boolean): Finding[] {
  const out: Finding[] = [];
  const at = contactPage?.status === 200 ? contactPage.url : home;
  const direct = c.emails.length + c.phones.length;
  if (!direct && !c.hasForm) out.push({ id: "contact-missing", severity: reliable ? "problem" : "confirm", title: "Shoppers have no clear way to contact you", why: "Google asks for at least one working contact method that shoppers can see before checkout.", fix: "Add a contact page with an email address or phone number, and link it in your footer.", evidence: [{ url: at, detail: "No email address, phone number or contact form found on the pages we read." }], basis: "google_rule", source: G.contact });
  else if (!direct) out.push({ id: "contact-form-only", severity: "improve", title: "A contact form is the only way to reach you", why: "Google asks for contact details that match your Merchant Center account. A form alone shows none.", fix: "Add the same email address or phone number that you use in Merchant Center.", evidence: [{ url: at, detail: "We found a form, but no email address or phone number." }], basis: "google_rule", source: G.contact });
  if (!c.hasAddress) out.push({ id: "address-missing", severity: "confirm", title: "We did not see a business address", why: "Google compares your business address with your Merchant Center account.", fix: "Show the same business address that is in Merchant Center on your contact page. Use a registered or service address if you work from home.", evidence: [{ url: at, detail: "No postal address recognised on the home, contact or policy pages." }], basis: "google_rule", source: G.contact });
  return out;
}

const FREE_MAIL = /^(?:gmail|googlemail|yahoo|outlook|hotmail|live|icloud|me|aol|proton|protonmail|gmx|mail|msn)\./;
export function emailConflictFindings(pages: { url: string; emails: string[] }[], storeHost: string): Finding[] {
  const root = (h: string) => { const l = h.replace(/^www\./, "").split("."); return l.slice(/^(?:co|com|org|net|ac|gov|ltd)$/.test(l.at(-2) ?? "") && l.at(-1)!.length === 2 ? -3 : -2).join("."); };
  const seen = new Map<string, Evidence>();
  for (const p of pages) for (const e of p.emails) {
    const d = e.split("@")[1];
    if (!d || FREE_MAIL.test(d) || /(?:shopify|klaviyo|paypal|google|facebook|apple|meta|oag|gov|privacy|legal)/i.test(e)) continue;
    if (!seen.has(root(d))) seen.set(root(d), { url: p.url, detail: `Shows ${e}` });
  }
  if (seen.size < 2 || !seen.has(root(storeHost))) return [];
  return [{ id: "email-domains-differ", severity: "confirm", title: "Your pages show email addresses from different businesses", why: "Leftover details from another business can look like a false identity.", fix: "Check each address below and remove any that is not yours.", evidence: [...seen.values()].slice(0, 5), basis: "google_rule", source: G.misrep }];
}

// ---------- Unfinished content ----------
const PLACEHOLDERS: [RegExp, string][] = [
  [/lorem ipsum/i, "sample text"],
  [/\[(?!email[\s\u00a0]protected\])\s{0,3}(?:insert|your|add|enter|company|store|business|link|if applicable|phone|email|address|number|date|name)\b[^\]]{0,80}\]/i, "an unfilled template field"],
  [/\{\{\s{0,3}[\w .|'"]{1,80}\}\}/, "an unfilled template field"],
  [/\b(?:info|support|contact|hello|name|you|email)@(?:example|yourdomain|yourstore|domain|yourcompany)\.com\b/i, "a sample email address"],
  [/use this (?:text|section) to (?:share|welcome|explain|talk|describe)/i, "default theme text"],
  [/pair text with an image to focus on your chosen product/i, "default theme text"],
  [/\btalk about your brand\b/i, "default theme text"],
  [/share information about your brand with your customers/i, "default theme text"],
  [/\bexample product (?:title|name)\b/i, "a sample product"],
  // Taken from the default text in Shopify's own Dawn theme.
  [/share contact information, store details, and brand content with your customers/i, "default theme text"],
  [/tell your brand['’]s story through images/i, "default theme text"],
  [/\bslideshow about our brand\b/i, "default theme text"],
];
export function placeholderFindings(pages: Page[]): Finding[] {
  const ev: Evidence[] = [];
  for (const p of pages) if (p.status === 200) for (const [re, what] of PLACEHOLDERS) {
    const m = re.exec(p.text);
    if (m) ev.push({ url: p.url, detail: `Shows ${what}: “${quote(p.text, m.index, m[0].length)}”` });
  }
  if (!ev.length) return [];
  return [{ id: "placeholder-text", severity: "problem", title: "Unfinished template text is visible to shoppers", why: "Google names templated content and placeholder text as signs of an unfinished store.", fix: "Replace or delete each piece of text below.", evidence: ev.slice(0, 6), affected: ev.length, basis: "google_rule", source: G.editorial }];
}
export function defaultSocialFindings(social: { url: string; href: string }[]): Finding[] {
  const bad = social.filter((s) => /\/\/(?:www\.)?(?:facebook|instagram|x|twitter|youtube|pinterest|tiktok)\.com\/(?:@?shopify|yourpage|yourusername|username|wordpress|woocommerce)\/?(?:[?#].*)?$/i.test(s.href) || /\.tumblr\.com/i.test(s.href) && /shopify/i.test(s.href));
  if (!bad.length) return [];
  return [{ id: "default-social-links", severity: "problem", title: "Social icons lead to someone else's profile", why: "Google asks that contact and social links work and lead to the right page.", fix: "Point each icon at your own profile, or remove it.", evidence: bad.slice(0, 5).map((s) => ({ url: s.url, detail: `Links to ${s.href}` })), basis: "google_rule", source: G.editorial }];
}

// ---------- Products ----------
// Listings that stores keep public for other reasons, such as bundle builders and trade orders. They are rarely sent to Google.
const NOT_RETAIL = /gift ?card|sample|swatch|insurance|protection|warranty|deposit|donation|free gift|mailer|bundle|build (?:a|your)|custom|mix(?:ed)? (?:&|and) match|wholesale|\bfaire\b|\bcase of\b|subscription/i;
// Narrower: ordinary bundles do go to Google, so their photos count.
const TRADE_ONLY = /wholesale|\bfaire\b|mailer|swatch/i;
export const IMAGE_MIN = 500;
export const IMAGE_DEADLINE = "2027-01-31";
const list = (ps: { url: string; detail: string }[]) => ps.slice(0, 300);

export function imageFindings(products: Product[]): Finding[] {
  let checked = 0;
  const main: Evidence[] = [], extra: Evidence[] = [];
  for (const p of products) if (!TRADE_ONLY.test(p.title)) p.images.forEach((i, n) => {
    if (!i.width || !i.height) return;
    checked++;
    if (i.width < IMAGE_MIN || i.height < IMAGE_MIN) (n === 0 ? main : extra).push({ url: p.url, detail: `“${p.title}”: ${n === 0 ? "main image" : `image ${n + 1}`} is ${i.width} x ${i.height} pixels` });
  });
  const out: Finding[] = [];
  const common = { why: `Google will require at least ${IMAGE_MIN} x ${IMAGE_MIN} pixels from 31 January 2027. Google says it may improve some small images itself, but you cannot count on which ones.`, fix: "Upload a larger original photo. Do not stretch the small one, because Google also rejects upscaled images.", outOf: checked, basis: "google_rule" as const, source: G.spec, deadline: IMAGE_DEADLINE };
  if (main.length) out.push({ ...common, id: "images-too-small", severity: "problem", title: `${main.length === 1 ? "1 main product image is" : `${main.length} main product images are`} smaller than Google's new minimum`, evidence: list(main), affected: main.length });
  if (extra.length) out.push({ ...common, id: "extra-images-too-small", severity: "improve", title: `${extra.length === 1 ? "1 additional image is" : `${extra.length} additional images are`} smaller than Google's new minimum`, evidence: list(extra), affected: extra.length });
  const none = products.filter((p) => !p.images.length && !NOT_RETAIL.test(p.title));
  if (none.length) out.push({ id: "images-missing", severity: "confirm", title: `${none.length === 1 ? "1 product has" : `${none.length} products have`} no image`, why: "Google requires a main image for every product you send it.", fix: "Add at least one clear photo. If you never send these products to Google, you can ignore this.", evidence: list(none.map((p) => ({ url: p.url, detail: `“${p.title}”` }))), affected: none.length, outOf: products.length, basis: "google_rule", source: G.spec });
  return out;
}

const PROMO = /\b(?:free (?:shipping|delivery|gift)|best (?:price|seller|deal)s?|buy (?:now|\d+ get)|limited (?:time|offer)|(?:hot|flash|clearance|black friday|cyber monday) (?:sale|deal)s?|on sale|(?:\d{1,2}|up to \d{1,2}) ?% off|lowest price|order now|today only)\b/i;
export function titleFindings(products: Product[]): Finding[] {
  const out: Finding[] = [];
  const add = (id: string, hit: Product[], severity: Finding["severity"], title: (n: number) => string, why: string, fix: string) => {
    if (hit.length) out.push({ id, severity, title: title(hit.length), why, fix, evidence: list(hit.map((p) => ({ url: p.url, detail: `“${p.title.slice(0, 160)}”` }))), affected: hit.length, outOf: products.length, basis: "google_rule", source: G.spec });
  };
  const n = (c: number, one: string, many: string) => c === 1 ? `1 product title ${one}` : `${c} product titles ${many}`;
  add("title-promo", products.filter((p) => PROMO.test(p.title)), "problem", (c) => n(c, "contains sales wording", "contain sales wording"), "Google does not allow promotional text in titles.", "Keep only what the product is: brand, type, size, colour or material.");
  add("title-caps", products.filter((p) => { const l = p.title.replace(/[^\p{L}]/gu, ""); return l.length >= 12 && p.title.split(/\s+/).length >= 3 && l === l.toUpperCase() && l !== l.toLowerCase(); }), "improve", (c) => n(c, "is all capitals", "are all capitals"), "Google asks for titles without capital letters used for emphasis.", "Rewrite in normal sentence or title case.");
  add("title-long", products.filter((p) => p.title.length > 150), "improve", (c) => n(c, "is longer than 150 characters", "are longer than 150 characters"), "Google's limit is 150 characters.", "Put the most important words first and cut the rest.");
  return out;
}

export function priceFindings(products: Product[]): Finding[] {
  const out: Finding[] = [];
  const zero = products.filter((p) => p.price === 0 && !NOT_RETAIL.test(p.title));
  if (zero.length) out.push({ id: "price-zero", severity: "confirm", title: `${zero.length === 1 ? "1 product is" : `${zero.length} products are`} priced at zero`, why: "Google does not accept a price of zero for normal products.", fix: "Set the real price. If these are free extras that you never send to Google, you can ignore this.", evidence: list(zero.map((p) => ({ url: p.url, detail: `“${p.title}”` }))), affected: zero.length, outOf: products.length, basis: "google_rule", source: G.spec });
  const odd = products.filter((p) => p.price !== null && p.compareAt !== null && p.compareAt > 0 && p.price > 0 && p.compareAt < p.price);
  if (odd.length) out.push({ id: "compare-at-wrong", severity: "improve", title: `${odd.length === 1 ? "1 product has" : `${odd.length} products have`} a “was” price lower than the current price`, why: "The sale information contradicts itself, so shoppers and Google cannot tell the real price.", fix: "Raise the “was” price to the true earlier price, or clear it.", evidence: list(odd.map((p) => ({ url: p.url, detail: `“${p.title}”: was ${p.compareAt}, now ${p.price}` }))), affected: odd.length, outOf: products.length, basis: "good_practice" });
  const priced = products.filter((p) => p.price);
  const sale = priced.filter((p) => p.compareAt && p.compareAt > p.price!);
  if (priced.length >= 10 && sale.length / priced.length >= 0.9) out.push({ id: "everything-on-sale", severity: "confirm", title: "Almost every product shows a discount", why: "This is our judgement, not a published limit: a store that is always on sale can look like it uses false “was” prices.", fix: "Keep “was” prices only where you really sold at that price recently.", evidence: list(sale.slice(0, 3).map((p) => ({ url: p.url, detail: `“${p.title}”: was ${p.compareAt}, now ${p.price}` }))), affected: sale.length, outOf: priced.length, basis: "good_practice" });
  return out;
}

export interface PageOffer { product: Product; url: string; offers: { price: number; availability?: string }[]; comparable: boolean }
export function offerFindings(items: PageOffer[]): Finding[] {
  const out: Finding[] = [];
  const same = (a: number, b: number) => Math.abs(a - b) < 0.011;
  const price = items.filter((i) => i.comparable && i.offers.length && i.product.prices.length && !i.offers.some((o) => i.product.prices.some((p) => same(p, o.price))));
  if (price.length) out.push({ id: "price-mismatch", severity: "problem", title: "The price in your page data differs from your store price", why: "Google compares the price in your page data, on the page and at checkout. A difference can get the product disapproved.", fix: "Update the theme or app that writes the product data, then test the page with Google's Rich Results Test.", evidence: list(price.map((i) => ({ url: i.url, detail: `“${i.product.title}”: page data says ${i.offers[0].price}, the store says ${[...new Set(i.product.prices)].slice(0, 3).join(" or ")}` }))), affected: price.length, outOf: items.length, basis: "google_rule", source: G.spec });
  const stock = items.filter((i) => i.offers.length && i.product.available !== null && i.offers.every((o) => o.availability) && (i.product.available ? i.offers.every((o) => /OutOfStock|SoldOut/i.test(o.availability!)) : i.offers.every((o) => /InStock/i.test(o.availability!))));
  if (stock.length) out.push({ id: "stock-mismatch", severity: "problem", title: "The stock status in your page data is wrong", why: "Google requires the same availability in your page data, on the page and at checkout.", fix: "Update the theme or app that writes the product data.", evidence: list(stock.map((i) => ({ url: i.url, detail: `“${i.product.title}” is ${i.product.available ? "in stock" : "sold out"}, but the page data says ${i.product.available ? "out of stock" : "in stock"}` }))), affected: stock.length, outOf: items.length, basis: "google_rule", source: G.spec });
  const none = items.filter((i) => !i.offers.length);
  if (items.length >= 2 && none.length === items.length) out.push({ id: "no-product-data", severity: "improve", title: "Product pages do not include price data that Google can read", why: "Without it, Google cannot confirm that your listing matches your page.", fix: "Turn on product structured data in your theme or an SEO app.", evidence: list(none.map((i) => ({ url: i.url, detail: "No product price found in the page's structured data." }))), affected: none.length, outOf: items.length, basis: "good_practice" });
  return out;
}

export function httpsFinding(home: string): Finding[] {
  return home.startsWith("https:") ? [] : [{ id: "no-https", severity: "problem", title: "Your store does not open over a secure connection", why: "Google expects shoppers' details to be collected over a secure connection.", fix: "Turn on the free SSL certificate in your store or hosting settings.", evidence: [{ url: home, detail: "The home page opened over http, not https." }], basis: "google_rule", source: G.misrep }];
}
