/**
 * Reading a repository's recent pull-request runs from GitHub: the run list, then each run's jobs with their steps
 * (every attempt). Read-only. One request per run for its jobs, plus one per hundred runs for the list.
 */

export const DEFAULT_DAYS = 30;
export const DEFAULT_MAX_RUNS = 300;

/** Runs this many job requests at once. */
const CONCURRENCY = 6;

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The repository and its completed pull-request runs from the last `days` days, newest first, at most `maxRuns`,
 * each with `jobs`. `onProgress(done, total)` is called as jobs arrive.
 */
export async function readPullRequestRuns(client, fullName, options = {}) {
  return readRuns(client, fullName, { ...options, event: "pull_request" });
}

/** Like `readPullRequestRuns`, for any event (`event` left out: every run, as a bill counts them). */
export async function readRuns(client, fullName, { days = DEFAULT_DAYS, maxRuns = DEFAULT_MAX_RUNS, now = new Date(), onProgress, event } = {}) {
  const repo = await client.get(`/repos/${fullName}`);
  const since = new Date(now.getTime() - days * 86_400_000);
  const runs = await client.all(
    `/repos/${fullName}/actions/runs`,
    { event, status: "completed", created: `>=${since.toISOString().slice(0, 10)}`, per_page: 100 },
    "workflow_runs",
    maxRuns,
  );
  let done = 0;
  await mapLimit(runs, CONCURRENCY, async (run) => {
    run.jobs = await client.all(`/repos/${fullName}/actions/runs/${run.id}/jobs`, { filter: "all", per_page: 100 }, "jobs");
    done += 1;
    onProgress?.(done, runs.length);
  });
  return {
    repo: { full_name: repo.full_name, private: repo.private, html_url: repo.html_url, default_branch: repo.default_branch },
    runs,
    since: since.toISOString(),
    until: now.toISOString(),
  };
}
