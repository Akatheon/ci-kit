import { KIT, nextStep } from "../config.mjs";
import { day, dollars, duration, escapeHtml as e, integer, percent, short } from "../core/format.mjs";
import { closingLine } from "../core/metrics.mjs";
import { LIST_PRICE_CHECKED, LIST_PRICE_SOURCE } from "../core/pricing.mjs";

/** The slowest path's segments, in the order they happen. Test steps carry the one colour; the rest are greys. */
export const SEGMENTS = [
  { key: "before", label: "Waiting for the run to start", color: "#e2e8f0" },
  { key: "machine", label: "Waiting for a machine", color: "#cbd5e1" },
  { key: "setup", label: "Steps before the tests", color: "#94a3b8" },
  { key: "tests", label: "Test steps", color: "#0369a1" },
  { key: "after", label: "Steps after the tests", color: "#64748b" },
  { key: "nontest", label: "Jobs that ran no tests", color: "#475569" },
  { key: "other", label: "Waits between jobs and steps", color: "#f1f5f9" },
];

const link = (url, text) => (url ? `<a href="${e(url)}">${text}</a>` : text);

function pathBar(summary) {
  const total = Object.values(summary.path).reduce((a, b) => a + b, 0);
  if (total <= 0) return "";
  const parts = SEGMENTS.map((s) => ({ ...s, value: summary.path[s.key], share: summary.path[s.key] / total })).filter((s) => s.value > 0);
  const bar = parts
    .map((s) => `<span style="flex:${s.share.toFixed(4)};background:${s.color}" title="${e(s.label)}: ${percent(s.share)}"></span>`)
    .join("");
  const legend = parts
    .map(
      (s) =>
        `<li${s.key === "tests" ? ' class="hl"' : ""}><i style="background:${s.color}"></i><span>${e(s.label)}</span><b>${percent(s.share)}</b></li>`,
    )
    .join("");
  return `<div class="bar" role="img" aria-label="Where pull-request wait went on the slowest path">${bar}</div><ul class="legend">${legend}</ul>`;
}

function minutesBlock(summary) {
  const m = summary.minutes;
  const rows = Object.entries(m.byOs).map(([os, n]) => `<tr><td>${e(os)}</td><td class="n">${integer(n)}</td></tr>`);
  for (const [label, n] of Object.entries(m.unpriced)) rows.push(`<tr><td>${e(label)} <small>(no list price used)</small></td><td class="n">${integer(n)}</td></tr>`);
  if (m.selfHosted) rows.push(`<tr><td>Self-hosted <small>(GitHub bills no minutes)</small></td><td class="n">${integer(m.selfHosted)}</td></tr>`);
  return rows.join("");
}

export function renderHtml(summary, { generatedAt = new Date().toISOString() } = {}) {
  const s = summary;
  const priv = s.repo.private;
  const enough = s.wait.n >= 5;
  const excluded = Object.entries(s.excluded)
    .map(([why, n]) => `${n} ${e(why)}`)
    .join(", ");
  const topJobs = s.jobs
    .slice(0, 6)
    .map((j) => `<tr><td>${link(j.url, e(j.name))}</td><td class="n">${duration(j.median)}</td><td class="n">${duration(j.p90)}</td><td class="n">${j.n}</td></tr>`)
    .join("");
  const steps = s.testStepsCounted.length
    ? s.testStepsCounted
        .slice(0, 12)
        .map((t) => `<li><code>${e(t.name)}</code> <small>${t.n}</small></li>`)
        .join("")
    : "<li>No step on the slowest path matched the test pattern. Re-run with <code>--test-steps</code> and your step's name.</li>";
  const pushes = s.pushes
    .map(
      (p) =>
        `<tr id="p-${e(short(p.sha))}"><td>${day(p.startedAt)}</td><td>${link(p.url, `<code>${e(short(p.sha))}</code>`)}${p.pr ? ` <small>#${p.pr}</small>` : ""}</td><td class="n">${duration(p.wait)}</td><td class="n">${duration(p.path.tests)}</td><td>${p.chain.map((j) => link(j.url, e(j.name))).join(" &rarr; ")}</td><td>${p.failed ? "failed" : "passed"}${p.ranTests ? "" : " <small>(no tests)</small>"}</td></tr>`,
    )
    .join("");

  const dollarTile = priv
    ? `<div class="kpi"><b>${dollars(s.minutes.dollars)}</b><span>at GitHub list price for ${integer(s.minutes.billed)} billed runner minutes</span></div>`
    : `<div class="kpi"><b>${integer(s.minutes.billed)}</b><span>runner minutes, all jobs and attempts (public repository: no dollar figure)</span></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>CI wait report: ${e(s.repo.name)}</title>
<style>
:root{color-scheme:light;--ink:#0b1324;--mute:#566275;--line:#e3e9f0;--soft:#f6f8fb;--hl:#0369a1;--hlf:#ecf6fc}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:15px/1.5 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:1080px;margin:0 auto;padding:36px 28px 48px}
a{color:var(--hl);text-underline-offset:2px}
h1{font-size:28px;line-height:1.15;margin:0;letter-spacing:-.01em}
h2{font-size:15px;margin:0 0 8px}
.meta{color:var(--mute);font-size:13.5px;margin-top:6px}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:22px 0 18px}
.kpi{border-top:3px solid var(--ink);padding-top:8px}
.kpi b{display:block;font-size:28px;line-height:1.1;font-variant-numeric:tabular-nums}
.kpi span{display:block;color:var(--mute);font-size:13px;margin-top:4px}
.kpi.hl{border-color:var(--hl)}.kpi.hl b{color:var(--hl)}
.panel{border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-top:14px}
.bar{display:flex;height:26px;border-radius:6px;overflow:hidden;gap:2px;background:#fff}
.legend{list-style:none;margin:10px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 18px;font-size:13.5px}
.legend li{display:flex;align-items:center;gap:8px}
.legend i{width:12px;height:12px;border-radius:3px;flex:none;border:1px solid #cbd5e1}
.legend b{margin-left:auto;font-variant-numeric:tabular-nums}
.legend .hl{color:var(--hl);font-weight:600}
.cols{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:14px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;color:var(--mute);font-weight:500;font-size:12.5px;padding:5px 6px;border-bottom:1px solid var(--line)}
td{padding:5px 6px;border-bottom:1px solid var(--line);vertical-align:top}
table.pushes td:first-child{white-space:nowrap}
.scroll{overflow-x:auto}
td{overflow-wrap:anywhere}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
small{color:var(--mute)}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}
.steps{margin:0;padding-left:18px;font-size:13.5px}
.close{background:var(--hlf);border:1px solid #bae6fd;border-radius:12px;padding:14px 16px;margin-top:14px}
.close p{margin:0}
.close .line{font-size:16px;font-weight:600}
.close .next{margin-top:8px;font-size:14px}
.defs{font-size:12.5px;color:var(--mute);margin-top:16px;columns:2 320px;column-gap:24px}
.defs p{margin:0 0 6px;break-inside:avoid}
.appendix{margin-top:28px}
.note{font-size:13px;color:var(--mute);margin-top:6px}
@media (max-width:720px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.cols{grid-template-columns:minmax(0,1fr)}.legend{grid-template-columns:minmax(0,1fr)}}
@media print{main{padding:0}.appendix{break-before:page}a{color:inherit}}
</style>
</head>
<body>
<main>
<h1>Where pull-request wait went: ${link(s.repo.url, e(s.repo.name))}</h1>
<p class="meta">${s.wait.n} ${e(s.wait.basis)}${s.wait.others.n ? ` (and ${s.wait.others.n} that ran none, median ${duration(s.wait.others.median)})` : ""}, from ${s.window.runsRead} pull-request runs, ${day(s.window.since)} to ${day(s.window.until)}${s.window.maxRuns && s.window.runsRead >= s.window.maxRuns ? ` (the newest ${s.window.maxRuns} runs)` : ""}. Read-only, measured from GitHub's own run records.${excluded ? ` Left out: ${excluded}.` : ""}${enough ? "" : " Fewer than 5 pushes: read the figures as examples, not a median you can rely on."}</p>

<section class="kpis">
 <div class="kpi"><b>${link(s.wait.medianPush?.url, duration(s.wait.median))}</b><span>median pull-request wait, ${e(s.wait.basis)}</span></div>
 <div class="kpi"><b>${link(s.wait.p90Push?.url, duration(s.wait.p90))}</b><span>slowest 10% waited at least this</span></div>
 <div class="kpi hl"><b><a href="#pushes">${percent(s.testShare)}</a></b><span>of that wait was test steps, on the slowest path</span></div>
 ${dollarTile}
</section>

<section class="panel">
 <h2>The slowest path of every push, added up</h2>
 ${pathBar(s)}
</section>

<section class="cols">
 <div class="panel">
  <h2>Slowest jobs</h2>
  <table><thead><tr><th>Workflow / job</th><th class="n">Median</th><th class="n">Slowest 10%</th><th class="n">Runs</th></tr></thead><tbody>${topJobs}</tbody></table>
  <p class="note">Waiting for a machine: median ${duration(s.machineWait.median)} a job. Re-runs: ${s.reruns.runs} ${s.reruns.runs === 1 ? "run" : "runs"}, ${integer(s.reruns.minutes)} runner minutes in attempts after the first.</p>
 </div>
 <div class="panel">
  <h2>Steps counted as tests</h2>
  <ul class="steps">${steps}</ul>
  <p class="note">Test steps were ${percent(s.minutes.testStepShare)} of all job time, every job counted.</p>
 </div>
</section>

<section class="panel">
 <h2>Runner minutes in this window</h2>
 <table><tbody>${minutesBlock(s)}</tbody></table>
 <p class="note">${priv ? `Dollars at GitHub's list price for standard hosted runners (${e(LIST_PRICE_CHECKED)}, <a href="${LIST_PRICE_SOURCE}">source</a>); your contract may differ.` : "Standard hosted runners cost nothing in public repositories, so no dollar figure is shown."}</p>
</section>

<section class="close">
 <p class="line">${e(closingLine(s))}</p>
 <p class="next">${e(nextStep(priv))}</p>
</section>

<section class="defs">
 ${Object.values(s.definitions)
   .map((d) => `<p>${e(d)}</p>`)
   .join("")}
 <p>Test pattern: ${e(s.testPattern)}. Made with the ${e(KIT.name)} ${e(KIT.version)} on ${day(generatedAt)}. This file stays on your machine unless you share it.</p>
</section>

<section class="appendix" id="pushes">
 <h2>Every push measured</h2>
 <div class="scroll"><table class="pushes"><thead><tr><th>Day</th><th>Commit</th><th class="n">Wait</th><th class="n">Test steps</th><th>Slowest path</th><th>Result</th></tr></thead><tbody>${pushes}</tbody></table></div>
</section>
</main>
</body>
</html>
`;
}
