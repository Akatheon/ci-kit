import { KIT, nextStep } from "../config.mjs";
import { day, dollars, duration, escapeHtml as e, integer, percent } from "../core/format.mjs";
import { billedMinutes, closingLine, summarize, testStepClassifier } from "../core/metrics.mjs";
import { LIST_PRICE_CHECKED, LIST_PRICE_SOURCE, runnerPrice } from "../core/pricing.mjs";
import { sum } from "../core/stats.mjs";

/**
 * A one-page CI bill: the window's runner minutes by event, workflow and runner, dollars at GitHub's list price
 * (private repositories), the share of minutes in test steps, re-run minutes, and the hours pull requests waited.
 * Engineer cost appears only when the reader gives an hourly rate. Nothing is projected.
 */
export function billSummary({ repo, runs, since, until, rate = null, testSteps, capped = false }) {
  const isTest = testStepClassifier(testSteps);
  const jobs = new Map();
  for (const run of runs) for (const job of run.jobs ?? []) jobs.set(job.id, { job, run });
  const at = (s) => (s ? Date.parse(s) : Number.NaN);
  const secs = (a, b) => (Number.isFinite(at(a)) && Number.isFinite(at(b)) ? Math.max(0, (at(b) - at(a)) / 1000) : 0);

  const byEvent = {};
  const byWorkflow = {};
  const byOs = {};
  let billed = 0;
  let money = 0;
  let unpriced = 0;
  let testSeconds = 0;
  let jobSeconds = 0;
  let rerunMinutes = 0;
  for (const { job, run } of jobs.values()) {
    const minutes = billedMinutes(job);
    const price = runnerPrice(job.labels);
    jobSeconds += secs(job.started_at, job.completed_at);
    for (const st of job.steps ?? []) if (isTest(st.name)) testSeconds += secs(st.started_at, st.completed_at);
    if ((job.run_attempt ?? 1) > 1) rerunMinutes += minutes;
    if (price.selfHosted) continue;
    billed += minutes;
    byEvent[run.event] = (byEvent[run.event] ?? 0) + minutes;
    byWorkflow[run.name] = (byWorkflow[run.name] ?? 0) + minutes;
    if (price.unknown) {
      unpriced += minutes;
      continue;
    }
    byOs[price.os] = (byOs[price.os] ?? 0) + minutes;
    money += minutes * price.perMinute;
  }

  const pr = summarize({ repo, runs: runs.filter((r) => r.event === "pull_request"), since, until, testSteps });
  const waitHours = sum(pr.pushes.map((p) => p.wait)) / 3600;
  const days = Math.max(1, (Date.parse(until) - Date.parse(since)) / 86_400_000);

  return {
    repo: { name: repo.full_name, private: Boolean(repo.private), url: repo.html_url },
    window: { since, until, days: Math.round(days), runs: runs.length, capped },
    billed,
    dollars: repo.private ? money : null,
    unpriced,
    byEvent,
    byWorkflow: Object.entries(byWorkflow).sort((a, b) => b[1] - a[1]),
    byOs,
    testShare: jobSeconds > 0 ? testSeconds / jobSeconds : null,
    rerunMinutes,
    pr: { pushes: pr.wait.n, median: pr.wait.median, waitHours, engineerCost: rate ? waitHours * rate : null, testShare: pr.testShare },
    rate,
    closing: closingLine(pr),
  };
}

export function renderBillHtml(b, { generatedAt = new Date().toISOString() } = {}) {
  const rows = (entries) => entries.map(([k, v]) => `<tr><td>${e(k)}</td><td class="n">${integer(v)}</td><td class="n">${percent(b.billed ? v / b.billed : null)}</td></tr>`).join("");
  const money = b.repo.private ? dollars(b.dollars) : "n/a";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>CI bill: ${e(b.repo.name)}</title>
<style>
:root{color-scheme:light;--ink:#0b1324;--mute:#566275;--line:#e3e9f0;--hl:#0369a1}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:14px/1.5 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 28px}
h1{font-size:24px;margin:0}h2{font-size:14px;margin:18px 0 6px}
.meta{color:var(--mute);font-size:13px;margin-top:4px}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0}
.kpi{border-top:3px solid var(--ink);padding-top:6px}.kpi b{display:block;font-size:22px;font-variant-numeric:tabular-nums}.kpi span{color:var(--mute);font-size:12.5px}
.kpi.hl{border-color:var(--hl)}.kpi.hl b{color:var(--hl)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:4px 6px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--mute);font-weight:500}
.n{text-align:right;font-variant-numeric:tabular-nums}
.close{margin-top:18px;border:1px solid #bae6fd;background:#ecf6fc;border-radius:10px;padding:12px 14px}
.note{color:var(--mute);font-size:12px;margin-top:14px}
@media (max-width:720px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.cols{grid-template-columns:1fr}main{padding:24px 16px}}
@media print{main{padding:0}a{color:inherit}}
</style></head><body><main>
<h1>CI bill: ${e(b.repo.name)}</h1>
<p class="meta">${day(b.window.since)} to ${day(b.window.until)} (${b.window.days} ${b.window.days === 1 ? "day" : "days"}), ${integer(b.window.runs)} workflow runs${b.window.capped ? `: the newest ${integer(b.window.runs)}, the most this bill was asked to read, so it covers only these days. Run it with a larger --runs for the whole window` : ""}. Measured from GitHub's own run records; read-only.</p>
<section class="kpis">
 <div class="kpi"><b>${money}</b><span>${b.repo.private ? "at GitHub list price" : "public repository: GitHub does not bill standard runners here"}</span></div>
 <div class="kpi"><b>${integer(b.billed)}</b><span>billed runner minutes</span></div>
 <div class="kpi hl"><b>${percent(b.testShare)}</b><span>of all job time was test steps (every event)</span></div>
 <div class="kpi"><b>${b.pr.waitHours.toFixed(1)} h</b><span>pull requests spent waiting for checks (${b.pr.pushes} pushes, median ${duration(b.pr.median)})</span></div>
</section>
<section class="cols">
 <div><h2>By event</h2><table><thead><tr><th>Event</th><th class="n">Minutes</th><th class="n">Share</th></tr></thead><tbody>${rows(Object.entries(b.byEvent).sort((x, y) => y[1] - x[1]))}</tbody></table></div>
 <div><h2>By runner</h2><table><thead><tr><th>Runner</th><th class="n">Minutes</th><th class="n">Share</th></tr></thead><tbody>${rows(Object.entries(b.byOs))}${b.unpriced ? `<tr><td>Larger or unknown runners (not priced)</td><td class="n">${integer(b.unpriced)}</td><td class="n">${percent(b.unpriced / b.billed)}</td></tr>` : ""}</tbody></table></div>
</section>
<h2>By workflow</h2>
<table><thead><tr><th>Workflow</th><th class="n">Minutes</th><th class="n">Share</th></tr></thead><tbody>${rows(b.byWorkflow.slice(0, 8))}</tbody></table>
<p class="note">Re-runs: ${integer(b.rerunMinutes)} minutes in attempts after the first.${b.rate ? ` Pull-request wait at your rate of ${dollars(b.rate)} an hour: ${dollars(b.pr.engineerCost)}.` : ""}</p>
<section class="close"><p><b>${e(b.closing)}</b></p><p>${e(nextStep(b.repo.private))}</p></section>
<p class="note">Billed minutes round each job up to a whole minute, as GitHub bills them. Dollars use GitHub's list price for standard hosted runners (${e(LIST_PRICE_CHECKED)}, <a href="${LIST_PRICE_SOURCE}">source</a>); a contract may differ. Self-hosted runners are not billed by GitHub and are not counted. Made with the ${e(KIT.name)} ${e(KIT.version)} on ${day(generatedAt)}; this file stays on your machine unless you share it.</p>
</main></body></html>
`;
}
