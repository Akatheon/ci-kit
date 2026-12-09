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

/** GitHub returns at most this many runs for one filtered listing. */
export const GITHUB_LIST_CAP = 1000;

/**
 * Completed runs created in [since, until], newest first, at most `maxRuns`. A filtered listing stops at 1,000 runs,
 * so a longer window is read in steps, each ending where the last one's oldest run was.
 */
/** GitHub's date filter takes whole seconds. */
const stamp = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");

export async function listRuns(client, fullName, { event, since, until, maxRuns }) {
  const out = [];
  const seen = new Set();
  let end = stamp(until);
  for (let step = 0; step < 20 && out.length < maxRuns; step += 1) {
    const batch = await client.all(
      `/repos/${fullName}/actions/runs`,
      { event, status: "completed", created: `${stamp(since)}..${end}`, per_page: 100 },
      "workflow_runs",
      Math.min(GITHUB_LIST_CAP, maxRuns - out.length + 10), // a few more than needed: the step's first runs can repeat the last step's
    );
    let added = 0;
    for (const run of batch) {
      if (seen.has(run.id) || out.length >= maxRuns) continue;
      seen.add(run.id);
      out.push(run);
      added += 1;
    }
    if (batch.length < GITHUB_LIST_CAP || added === 0) break;
    end = batch[batch.length - 1].created_at;
  }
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
  const runs = await listRuns(client, fullName, { event, since, until: now, maxRuns });
  const capped = runs.length >= maxRuns;
  // When the cap is reached first, the runs cover less than the window asked for: say the span they do cover.
  const oldest = runs.length ? runs.reduce((a, r) => (r.created_at < a ? r.created_at : a), runs[0].created_at) : null;
  let done = 0;
  await mapLimit(runs, CONCURRENCY, async (run) => {
    run.jobs = await client.all(`/repos/${fullName}/actions/runs/${run.id}/jobs`, { filter: "all", per_page: 100 }, "jobs");
    done += 1;
    onProgress?.(done, runs.length);
  });
  return {
    repo: { full_name: repo.full_name, private: repo.private, html_url: repo.html_url, default_branch: repo.default_branch },
    runs,
    since: capped && oldest ? new Date(oldest).toISOString() : since.toISOString(),
    until: now.toISOString(),
    requestedSince: since.toISOString(),
    capped,
  };
}
