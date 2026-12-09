import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "../core/github.mjs";
import { verifyReceipt } from "../receipts/verify.mjs";
import { censusFromFiles, diffCensus, renderDiffMarkdown } from "./census.mjs";
import { readZip } from "./zip.mjs";

/**
 * The "every test ran" check, as a GitHub Actions step: today's census from the job's JUnit reports, compared by name
 * with the latest census saved on the base branch. It reads; it changes nothing in the repository.
 */

const env = process.env;
const input = (name, fallback = "") => (env[`CENSUS_${name}`] ?? "").trim() || fallback;

function output(key, value) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${String(value).replace(/\n/g, " ")}\n`);
}

function notice(message) {
  process.stdout.write(`::notice title=Every test ran?::${message}\n`);
}

/** The branch whose latest census this run is compared with. */
export function baseBranch(eventName, environment = env) {
  if (eventName === "pull_request" || eventName === "pull_request_target") return environment.GITHUB_BASE_REF || null;
  if (eventName === "merge_group") {
    try {
      const event = JSON.parse(readFileSync(environment.GITHUB_EVENT_PATH, "utf8"));
      return String(event.merge_group?.base_ref ?? "").replace(/^refs\/heads\//, "") || null;
    } catch {
      return null;
    }
  }
  return environment.GITHUB_REF_NAME || null;
}

/** The latest census saved by this workflow on `branch`, from a push run other than this one. Null when none is found. */
async function findBaseCensus(client, { repo, workflowFile, branch, artifact, currentRunId }) {
  const runs = await client.get(`/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/runs`, {
    branch,
    event: "push",
    status: "completed",
    per_page: 20,
  });
  for (const run of runs.workflow_runs ?? []) {
    if (String(run.id) === String(currentRunId)) continue;
    const list = await client.get(`/repos/${repo}/actions/runs/${run.id}/artifacts`, { name: artifact, per_page: 5 });
    const found = (list.artifacts ?? []).find((a) => !a.expired);
    if (!found) continue;
    const zip = await client.bytes(`/repos/${repo}/actions/artifacts/${found.id}/zip`);
    const entry = readZip(zip).find((e) => e.name.endsWith("census.json"));
    if (entry) return { census: JSON.parse(entry.data.toString("utf8")), runUrl: run.html_url };
  }
  return null;
}

/** The Turbo receipt and, beside it, the run's lists of known and selected tests (when Turbo wrote them). */
function readTurbo(path, publicKey) {
  if (!path) return null;
  const file = existsSync(path) && statSync(path).isDirectory() ? join(path, "receipt.json") : path;
  if (!existsSync(file)) return { verdict: { valid: false, reason: `no receipt at ${file}` } };
  const verdict = verifyReceipt(readFileSync(file, "utf8"), publicKey);
  const lines = (name) => {
    const p = join(dirname(file), name);
    return existsSync(p) ? new Set(readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean)) : null;
  };
  return { verdict, known: lines("known.txt"), selected: lines("selected.txt") };
}

export async function main() {
  const repo = env.GITHUB_REPOSITORY;
  const name = input("NAME", env.GITHUB_JOB || "tests");
  const artifact = `test-census-${name}`;
  const failOn = input("FAIL_ON", "none");
  const outDir = join(env.RUNNER_TEMP || ".", "akatheon-test-census");
  mkdirSync(outDir, { recursive: true });

  const source = {
    repo,
    sha: env.GITHUB_SHA,
    ref: env.GITHUB_REF,
    event: env.GITHUB_EVENT_NAME,
    run_id: env.GITHUB_RUN_ID,
    run_attempt: env.GITHUB_RUN_ATTEMPT,
    job: env.GITHUB_JOB,
    name,
  };
  const census = censusFromFiles(input("REPORTS").split(/\r?\n/), source);
  writeFileSync(join(outDir, "census.json"), JSON.stringify(census));
  output("census", join(outDir, "census.json"));
  output("artifact", artifact);

  let base = null;
  const branch = baseBranch(env.GITHUB_EVENT_NAME);
  const workflowFile = String(env.GITHUB_WORKFLOW_REF ?? "").split("@")[0].split("/").pop();
  if (branch && workflowFile && repo) {
    try {
      const client = createClient({ token: input("TOKEN") || null, baseUrl: env.GITHUB_API_URL || undefined });
      base = await findBaseCensus(client, { repo, workflowFile, branch, artifact, currentRunId: env.GITHUB_RUN_ID });
    } catch (error) {
      notice(`Could not read the base census (${error.message}). The job needs \`permissions: actions: read\`.`);
    }
  }

  const turbo = readTurbo(input("TURBO_RECEIPT"), input("PUBLIC_KEY"));
  const diff = diffCensus(base?.census ?? null, census, turbo);
  writeFileSync(join(outDir, "diff.json"), JSON.stringify(diff));
  let summary = renderDiffMarkdown(diff, { title: `Every test ran? (${name})` });
  if (!input("NAME")) summary += `\n\nThis census is named after the job (\`${name}\`). In a matrix, give each leg its own \`name\` input so each compares with its own base.`;
  if (base?.runUrl) summary += `\n\nCompared with the census of [the latest ${branch} run](${base.runUrl}). Read-only; made with the Akatheon Turbo CI kit.\n`;
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary + "\n");
  process.stdout.write(summary + "\n");

  output("verdict", diff.verdict);
  output("missing", diff.unaccounted.length + diff.newlySkipped.length);
  if (failOn === "missing" && diff.verdict === "tests missing") {
    process.stdout.write(`::error title=Every test ran?::${diff.unaccounted.length + diff.newlySkipped.length} tests that ran on ${branch} did not run here.\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    // The check reports; it never breaks a build by failing itself.
    process.stdout.write(`::warning title=Every test ran?::${error.message}\n`);
  });
}
