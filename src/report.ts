// Checks a list of stores and writes one readable report. Used for testing, not by the website.
import { scanStore } from "./scan.ts";
const out: string[] = [];
for (const s of process.argv.slice(2)) {
  try {
    const r = await scanStore(s);
    out.push(`### ${s}: ${r.platform}, ${r.status}${r.reasonCode ? ` (${r.reasonCode})` : ""}, ${r.seconds}s, ${r.coverage.pages} pages / ${r.coverage.products} products / ${r.coverage.images} images`);
    if (r.reason) out.push(r.reason);
    for (const f of r.findings) {
      out.push(`- **${f.severity} / ${f.id}** ${f.title}${f.affected ? ` [${f.affected}/${f.outOf ?? "?"}]` : ""}`);
      for (const e of f.evidence.slice(0, 3)) out.push(`  - ${e.detail.slice(0, 220)} <${e.url}>`);
    }
    if ((r as any).debug) out.push("<details><summary>what it saw</summary>\n\n```\n" + JSON.stringify((r as any).debug, null, 1).replace(/```/g, "") + "\n```\n</details>\n");
    out.push(`- passed: ${r.passed.join("; ") || "none"}`, `- not checked: ${r.notChecked.join(" ") || "nothing"}`);
  } catch (e) { out.push(`### ${s}: CRASHED: ${(e as Error).stack?.slice(0, 600)}`); }
}
// The zero-width space stops GitHub from notifying a person whose name looks like an address found on a store.
console.log(out.join("\n").replace(/@(?=\w)/g, "@\u200b").slice(0, 60_000));
