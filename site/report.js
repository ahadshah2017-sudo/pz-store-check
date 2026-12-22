import { counts, el, finding, plural, post } from "/shared.js";
const box = document.getElementById("report"), q = new URLSearchParams(location.search), id = q.get("id") ?? "", status = q.get("status");
const api = (method) => fetch("/api/report?id=" + encodeURIComponent(id), { method }).then(async (r) => ({ code: r.status, d: await r.json().catch(() => ({})) }));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
function draw(d, note) {
  const h = el("h1", d.store); h.tabIndex = -1;
  const act = el("div", "", "row actions"), say = el("p", note ?? "", "note"); say.setAttribute("role", "status");
  const add = (t, fn, cls = "btn plain") => { const b = el("button", t, cls); b.type = "button"; b.addEventListener("click", () => fn(b)); act.append(b); };
  if (d.canRecheck) add(d.deep ? "Check again" : "Run the full check", async (b) => { b.disabled = true; say.className = "busy"; say.textContent = "Checking your store. A large store can take up to a minute."; try { const r = await api("POST"); if (r.code === 200) return draw(r.d, "Checked just now."); say.textContent = r.d.error ?? "Too many tries. Wait a minute, then try again."; } catch { say.textContent = "The check did not finish. Try again."; } say.className = "err"; b.disabled = false; }, "btn");
  const first = act.firstChild;
  add("Copy report link", async (b) => { try { await navigator.clipboard.writeText(`${location.origin}/report/?id=${id}`); b.textContent = "Link copied"; } catch { say.textContent = "Copy the address from your browser instead."; } });
  add("Print or save as PDF", () => print());
  const until = new Date(d.recheckUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  box.replaceChildren(h, el("p", `Checked ${new Date(d.checkedAt).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" })}. We read ${plural(d.coverage.pages, "page", "pages")}, ${plural(d.coverage.products, "product", "products")} and ${plural(d.coverage.images, "photo", "photos")}.`), counts(d.counts),
    el("p", `Save this page's link. It is the only way back to your report, and anyone who has it can read it.${d.canRecheck ? ` You can check again until ${until}.` : ""}`), act, say, ...d.findings.map(finding));
  // The free check read only part of the store. Read the rest as soon as the report is paid for.
  if (!d.deep && d.canRecheck && !note) first.click();
  if (d.passed.length) { box.append(el("h2", "What passed")); const u = el("ul"); d.passed.forEach((p) => u.append(el("li", p))); box.append(u); }
  if (d.notChecked.length) { box.append(el("h2", "What we could not check")); const u = el("ul"); d.notChecked.forEach((p) => u.append(el("li", p))); box.append(u); }
}
async function start() {
  if (status === "failed" || status === "canceled") { const a = el("a", "Go back and try again"); a.href = "/"; box.replaceChildren(el("h1", "The payment did not go through"), el("p", "Your report has not been unlocked."), a); return; }
  for (let i = 0; i < 40; i++) {
    let r; try { r = await api("GET"); } catch { r = { code: 0 }; }
    if (r.code === 200) { history.replaceState(null, "", "/report/?id=" + encodeURIComponent(id)); return draw(r.d); }
    if (r.code === 404) { box.replaceChildren(el("h1", "Report not found"), el("p", r.d.error)); return; }
    if (r.code === 402 && !q.has("payment")) { const a = el("a", "Check a store"); a.href = "/"; box.replaceChildren(el("h1", "This report has not been bought yet"), el("p", "If you have just paid, wait a minute and reload this page."), a); return; }
    if (i === 0) box.replaceChildren(el("h1", "Unlocking your report"), el("p", "Waiting for Whop to confirm the payment. This usually takes a few seconds.", "busy"));
    await wait(i < 10 ? 2000 : 4000);
  }
  box.replaceChildren(el("h1", "Your payment is not confirmed yet"), el("p", "Keep this page's link and reload it in a few minutes. If it still is not open after an hour, contact us with your Whop receipt and we will fix it or refund you."));
}
start();
