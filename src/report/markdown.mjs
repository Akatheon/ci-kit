import { nextStep } from "../config.mjs";
import { day, dollars, duration, integer, percent } from "../core/format.mjs";
import { closingLine } from "../core/metrics.mjs";
import { SEGMENTS } from "./html.mjs";

/** The report in a few lines, for a terminal, an agent's answer or a pull-request comment. */
export function renderMarkdown(summary) {
  const s = summary;
  const total = Object.values(s.path).reduce((a, b) => a + b, 0);
  const lines = [];
  lines.push(`## Where pull-request wait went: ${s.repo.name}`);
  lines.push("");
  lines.push(`${s.wait.n} ${s.wait.basis}${s.wait.others.n ? ` (and ${s.wait.others.n} that ran none, median ${duration(s.wait.others.median)})` : ""}, from ${s.window.runsRead} pull-request runs, ${day(s.window.since)} to ${day(s.window.until)}. Read-only, measured.`);
  lines.push("");
  lines.push("| | |");
  lines.push("|---|---|");
  lines.push(`| Median pull-request wait | ${s.wait.medianPush ? `[${duration(s.wait.median)}](${s.wait.medianPush.url})` : "n/a"} |`);
  lines.push(`| Slowest 10% waited at least | ${s.wait.p90Push ? `[${duration(s.wait.p90)}](${s.wait.p90Push.url})` : "n/a"} |`);
  lines.push(`| Test steps, share of the wait | ${percent(s.testShare)} |`);
  lines.push(
    s.repo.private
      ? `| Runner minutes (GitHub list price) | ${integer(s.minutes.billed)} (${dollars(s.minutes.dollars)}) |`
      : `| Runner minutes | ${integer(s.minutes.billed)} |`,
  );
  lines.push(`| Re-runs | ${s.reruns.runs} ${s.reruns.runs === 1 ? "run" : "runs"}, ${integer(s.reruns.minutes)} minutes after the first attempt |`);
  lines.push("");
  if (total > 0) {
    lines.push("The slowest path, added up: " + SEGMENTS.filter((g) => s.path[g.key] > 0).map((g) => `${g.label.toLowerCase()} ${percent(s.path[g.key] / total)}`).join(", ") + ".");
    lines.push("");
  }
  if (s.testStepsCounted.length) {
    lines.push("Steps counted as tests: " + s.testStepsCounted.slice(0, 8).map((t) => `\`${t.name}\``).join(", ") + ".");
    lines.push("");
  }
  lines.push(`**${closingLine(s)}**`);
  lines.push("");
  lines.push(nextStep(s.repo.private));
  return lines.join("\n");
}
