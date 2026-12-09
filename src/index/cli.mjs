import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { KIT } from "../config.mjs";
import { duration, percent } from "../core/format.mjs";
import { DEFINITIONS } from "../core/metrics.mjs";
import { createClient, parseRepo, resolveToken } from "../core/github.mjs";
import { measureRepository } from "../report/generate.mjs";

/**
 * The PR wait index: the same measurement as the wait report, across a list of public projects, written as one JSON
 * file a page can render. Every row links to the runs it was measured from. Only public repositories are read.
 */

export const INDEX_FORMAT = "akatheon-pr-wait-index-1";

/** A list file: one `owner/name` a line, optionally followed by a label (`pytest`, `vitest`, `jest`); `#` comments. */
export function readList(text) {
  return text
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map((l) => {
      const [repo, runner = null] = l.split(/\s+/);
      return { repo: parseRepo(repo), runner };
    })
    .filter((x) => x.repo);
}

export function indexRow(summary, runner) {
  const median = summary.wait.median;
  return {
    repo: summary.repo.name,
    url: summary.repo.url,
    runner,
    pushes: summary.wait.n,
    median,
    p90: summary.wait.p90,
    testShare: summary.testShare,
    medianRun: summary.wait.medianPush?.url ?? null,
    p90Run: summary.wait.p90Push?.url ?? null,
    window: summary.window,
    enough: summary.wait.n >= 10 && median !== null,
  };
}

export function renderIndexMarkdown(index) {
  const rows = index.projects
    .filter((p) => p.enough)
    .sort((a, b) => a.median - b.median)
    .map((p) => `| [${p.repo}](${p.url}) | ${p.runner ?? ""} | ${p.pushes} | [${duration(p.median)}](${p.medianRun}) | [${duration(p.p90)}](${p.p90Run}) | ${percent(p.testShare)} |`);
  const thin = index.projects.filter((p) => !p.enough).map((p) => p.repo);
  return [
    `## Pull-request wait index, ${index.generatedAt.slice(0, 10)}`,
    "",
    "| Project | Tests | Pushes | Median wait | Slowest 10% | Test steps' share |",
    "|---|---|---:|---:|---:|---:|",
    ...rows,
    "",
    thin.length ? `Too few measured pushes to list: ${thin.join(", ")}.` : "",
    "",
    `Measured from each project's own GitHub Actions runs by the ${KIT.name} ${KIT.version}. ${DEFINITIONS.wait} ${DEFINITIONS.testShare}`,
  ].join("\n");
}

export async function runIndex(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      list: { type: "string" },
      days: { type: "string", default: "30" },
      runs: { type: "string", default: "200" },
      out: { type: "string", default: "pr-wait-index.json" },
      md: { type: "string" },
    },
  });
  const list = values.list ? readList(readFileSync(values.list, "utf8")) : positionals.map((p) => ({ repo: parseRepo(p), runner: null }));
  if (!list.length) throw new Error("Give repositories, or --list a file of them: turbo-ci index --list projects.txt");
  const client = createClient({ token: await resolveToken() });
  const projects = [];
  const skipped = [];
  for (const { repo, runner } of list) {
    process.stderr.write(`Measuring ${repo}\n`);
    try {
      const { summary } = await measureRepository(repo, { days: Number(values.days), maxRuns: Number(values.runs), client });
      if (summary.repo.private) {
        skipped.push({ repo, reason: "private" });
        continue;
      }
      projects.push(indexRow(summary, runner));
    } catch (e) {
      skipped.push({ repo, reason: e.message });
    }
  }
  const index = { format: INDEX_FORMAT, generatedAt: new Date().toISOString(), kit: KIT.version, days: Number(values.days), definitions: { wait: DEFINITIONS.wait, path: DEFINITIONS.path, testShare: DEFINITIONS.testShare }, projects, skipped };
  mkdirSync(dirname(resolve(values.out)), { recursive: true });
  writeFileSync(values.out, JSON.stringify(index, null, 2) + "\n");
  process.stdout.write(`Index: ${resolve(values.out)} (${projects.length} projects${skipped.length ? `, ${skipped.length} skipped` : ""})\n`);
  if (values.md) {
    writeFileSync(values.md, renderIndexMarkdown(index) + "\n");
    process.stdout.write(`Markdown: ${resolve(values.md)}\n`);
  }
}
