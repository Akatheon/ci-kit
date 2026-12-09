import { createClient, parseRepo, resolveToken } from "../core/github.mjs";
import { summarize } from "../core/metrics.mjs";
import { DEFAULT_DAYS, DEFAULT_MAX_RUNS, readPullRequestRuns } from "../core/runs.mjs";

/**
 * Reads a repository's recent pull-request runs and measures them. Shared by the command line, the MCP server and the
 * index, so each reads and measures the same way.
 */
export async function measureRepository(repoInput, { days = DEFAULT_DAYS, maxRuns = DEFAULT_MAX_RUNS, testSteps, client, onProgress, now } = {}) {
  const fullName = parseRepo(repoInput);
  if (!fullName) throw new Error(`Not a GitHub repository: ${repoInput}. Give owner/repo or its github.com address.`);
  const gh = client ?? createClient({ token: await resolveToken() });
  const data = await readPullRequestRuns(gh, fullName, { days, maxRuns, onProgress, now });
  const summary = summarize({ repo: data.repo, runs: data.runs, since: data.since, until: data.until, testSteps, maxRuns });
  return { summary, requests: gh.stats() };
}
