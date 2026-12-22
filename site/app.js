import { counts, el, finding, mailForm, plural, post } from "/shared.js";
const form = document.getElementById("ask"), out = document.getElementById("result"), btn = form.querySelector("button"), input = document.getElementById("store");
const show = (...n) => { const w = el("div", "", "wrap"); w.append(...n); out.replaceChildren(w); };
document.getElementById("monitor-mail").append(mailForm("monitor", "Get one email when monitoring opens", "Tell me"));

function offer(d) {
  const box = el("div", "", "offer");
  const extra = d.hidden.length ? `The other ${plural(d.hidden.length, "finding", "findings")}` : "A deeper check of your store";
  box.append(el("h3", d.buy ? "Get the full report for $39" : "The full report opens soon"), el("p", `${extra}, with a list of the pages and products to fix. It reads up to 1,000 products${d.moreProducts ? `, where the free check read ${d.coverage.products}` : ""}. Includes repeat checks for 30 days, so you can see what is fixed.`));
  if (!d.buy) { box.append(mailForm("report", "Get one email when it opens", "Tell me")); return box; }
  const b = el("button", "Buy the report, $39", "btn"), say = el("p", "One payment, not a subscription. You pay on Whop's secure page.", "note"); say.setAttribute("role", "status");
  b.addEventListener("click", async () => { b.disabled = true; try { const r = await post("/api/checkout", { id: d.id }); if (r.url) { location.assign(r.url); return; } say.textContent = r.detail ? `${r.error} (Test detail: ${r.detail})` : r.error; } catch { say.textContent = "The payment page did not open. You have not been charged. Try again."; } say.className = "err"; b.disabled = false; });
  box.append(b, say); return box;
}
form.addEventListener("submit", async (e) => {
  e.preventDefault(); btn.disabled = true; out.setAttribute("aria-busy", "true");
  show(el("p", "Checking your store. This can take up to 30 seconds.", "busy")); out.scrollIntoView({ block: "start" });
  try {
    const d = await post("/api/scan", { store: input.value });
    if (d.error || d.status !== "completed") { show(el("h2", "We could not check this store"), el("p", d.error || d.reason)); return; }
    const total = d.findings.length + d.hidden.length, h = el("h2", total ? `${d.store}: ${plural(total, "thing", "things")} to look at` : `${d.store}: we found nothing to fix`); h.tabIndex = -1;
    const parts = [h, counts(d.counts), el("p", `We read ${plural(d.coverage.pages, "page", "pages")}, ${plural(d.coverage.products, "product", "products")} and ${plural(d.coverage.images, "photo", "photos")}.${d.hidden.length ? " These are the three most serious findings." : ""}`), ...d.findings.map(finding)];
    if (d.smallPhotos && !d.findings.some((f) => f.id === "images-too-small")) parts.push(el("p", `${plural(d.smallPhotos, "product has a main photo", "products have a main photo")} below Google's new 500 x 500 minimum.`, "alarm"));
    if (d.fullReportAdds) parts.push(offer(d));
    if (d.notChecked.length) parts.push(el("p", "Not checked: " + d.notChecked.join(" "), "note"));
    show(...parts); h.focus({ preventScroll: true });
  } catch { show(el("h2", "The check did not finish"), el("p", "Check your connection and try again.")); }
  finally { btn.disabled = false; out.removeAttribute("aria-busy"); }
});
