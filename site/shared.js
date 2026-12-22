export const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
export const KIND = { problem: "Problem", improve: "Worth improving", confirm: "Please confirm" };
const SAID = /^[a-z0-9_-]{1,40}$/i;
const q = new URLSearchParams(location.search);
/** Which link brought the visitor, read from the address bar only. */
export const channel = [q.get("from"), q.get("utm_source")].find((x) => x && SAID.test(x)) ?? "direct";
export const post = async (url, body) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, ...body }) });
  if (r.status === 429) return { error: "Too many tries. Wait a minute, then try again." };
  return r.json();
};
post("/api/visit", { path: location.pathname }).catch(() => {});
export const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export function counts(c) {
  const rail = el("div", "", "count-rail");
  for (const [k, one, many] of [["problem", "problem", "problems"], ["improve", "to improve", "to improve"], ["confirm", "to confirm", "to confirm"]]) {
    const t = el("div", "", "tag"); t.append(el("b", String(c[k])), document.createTextNode(c[k] === 1 ? one : many)); rail.append(t);
  }
  return rail;
}
const safe = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
export function finding(f) {
  const box = el("article", "", "finding");
  box.append(el("span", KIND[f.severity], "kind " + f.severity), el("h3", f.title), el("p", f.why));
  const fix = el("p"); fix.append(el("strong", "How to fix it: "), document.createTextNode(f.fix)); box.append(fix);
  const ul = el("ul");
  for (const v of f.evidence) { const li = el("li", v.detail + " "); if (safe(v.url)) { const a = el("a", "Open page"); a.href = v.url; a.rel = "noopener nofollow"; a.target = "_blank"; a.setAttribute("aria-label", `Open page: ${v.detail}`.slice(0, 120)); li.append(a); } ul.append(li); }
  box.append(ul);
  if (f.moreEvidence) box.append(el("p", `And ${f.moreEvidence} more like this.`));
  const src = el("p", "", "src");
  if (f.source && safe(f.source.url)) { const a = el("a", f.source.label); a.href = f.source.url; a.rel = "noopener"; a.target = "_blank"; src.append("Based on ", a); } else src.textContent = "Our advice, not a published Google rule.";
  box.append(src); return box;
}
export function mailForm(about, label, button) {
  const f = el("form", "", "mail"), id = "m" + Math.random().toString(36).slice(2), l = el("label", label); l.htmlFor = id;
  const i = el("input"); i.type = "email"; i.id = id; i.required = true; i.autocomplete = "email"; i.placeholder = "name@example.com";
  const b = el("button", button, "btn plain"), row = el("div", "", "row"), say = el("p", "", "note"); say.setAttribute("role", "status"); row.append(i, b);
  f.append(l, row, say);
  f.addEventListener("submit", async (e) => { e.preventDefault(); b.disabled = true; say.className = "note";
    try { const d = await post("/api/email", { email: i.value, about }); if (d.error) { say.textContent = d.error; say.className = "err"; } else { say.textContent = "Saved. We'll send one email when it opens, and nothing else."; i.value = ""; } }
    catch { say.textContent = "Not saved. Check your connection and try again."; say.className = "err"; } finally { b.disabled = false; } });
  return f;
}
