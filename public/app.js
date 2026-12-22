const o = document.getElementById("o"), f = document.getElementById("f"), b = f.querySelector("button");
const el = (t, x, c) => { const e = document.createElement(t); if (x) e.textContent = x; if (c) e.className = c; return e; };
const NAMES = { problem: "Problem", improve: "Worth improving", confirm: "Please confirm" };
f.addEventListener("submit", async (e) => {
  e.preventDefault(); b.disabled = true; o.replaceChildren(el("p", "Reading the store. This takes up to 30 seconds."));
  try {
    const r = await fetch("/api/scan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: document.getElementById("u").value, channel: "test" }) });
    const d = r.status === 429 ? { error: "Too many checks. Wait a minute and try again." } : await r.json();
    o.replaceChildren();
    if (d.error || d.status !== "completed") { o.append(el("p", d.error || d.reason)); return; }
    o.append(el("h2", `${d.store}: ${d.counts.problem} problems, ${d.counts.improve} to improve, ${d.counts.confirm} to confirm`));
    for (const x of d.findings) { const s = el("div", "", "f"); s.append(el("p", `${NAMES[x.severity]}: ${x.title}`, "s"), el("p", x.why), el("p", "Fix: " + x.fix)); const u = el("ul"); x.evidence.forEach((v) => u.append(el("li", `${v.detail} (${v.url})`))); s.append(u); o.append(s); }
    if (d.hidden.length) o.append(el("p", `${d.hidden.length} more findings.`));
    o.append(el("p", `Read ${d.coverage.pages} pages, ${d.coverage.products} products and ${d.coverage.images} images in ${d.seconds} seconds. Platform: ${d.platform}. Passed: ${d.passed.join(", ") || "none"}.`));
    d.notChecked.forEach((n) => o.append(el("small", "Not checked: " + n + " ")));
  } catch { o.replaceChildren(el("p", "The check did not finish. Try again.")); } finally { b.disabled = false; }
});
