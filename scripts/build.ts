/** Copies site/ to dist/, fills in the owner's details and writes the security headers. */
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const e = process.env, launch = e.LAUNCHED === "1";
const need = { CONTACT_EMAIL: "[contact email to be added]", OPERATOR: "[business owner's name to be added]", SITE_URL: "https://pz-store-check.netlify.app" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const missing = Object.keys(need).filter((k) => !e[k]);
// The site must not open to the public with blanks in its legal pages.
if (launch && missing.length) { console.error("LAUNCHED=1 but these are not set: " + missing.join(", ")); process.exit(1); }
rmSync("dist", { recursive: true, force: true }); cpSync("site", "dist", { recursive: true });
const part = (n: string) => readFileSync(join("site/_parts", n), "utf8");
for (const f of readdirSync("dist", { recursive: true }) as string[]) if (f.endsWith(".html") && !f.startsWith("_parts")) {
  let h = readFileSync(join("dist", f), "utf8").replace("<!--top-->", part("top.html")).replace("<!--end-->", part("end.html"));
  for (const [k, v] of Object.entries(need)) h = h.replaceAll(`{{${k}}}`, esc(e[k] || v));
  if (!launch) h = h.replace("<head>", '<head><meta name="robots" content="noindex">');
  writeFileSync(join("dist", f), h);
}
rmSync("dist/_parts", { recursive: true });
writeFileSync("dist/_headers", `/*
  Content-Security-Policy: default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
${launch ? "" : "  X-Robots-Tag: noindex\n"}/report/*
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
`);
console.log(`Built dist/. Open to search engines: ${launch}. Still blank: ${missing.join(", ") || "nothing"}`);
