import { runnerPrice } from "./pricing.mjs";
import { itemAtMedian, itemAtPercentile, median, percentile, sum } from "./stats.mjs";

/**
 * The one definition of every figure this kit prints. The report, the badge, the no-install page, the MCP server and
 * the index all call `summarize`, so a number means the same thing wherever it appears.
 */
export const DEFINITIONS = {
  push: "A push: the pull_request workflow runs GitHub started together (within 2 minutes) for one head commit. Runs started later for the same commit, by a label or a re-open, are not part of its wait.",
  wait:
    "Pull-request wait: from the first of a push's runs being created to the last of its jobs finishing, first attempt only (wall clock). The headline figures count pushes where some job ran a test step; the others (a docs build, a release draft) are counted apart. Pushes with a cancelled or never-started run are left out and counted.",
  path:
    "The slowest path: from the job that finished last, back through each job it waited for, to the start. Its time is split into waiting for the run to start, waiting for a machine, steps before the tests, test steps, steps after the tests, jobs that ran no tests (builds, benchmarks, bots), and the rest (waits between jobs, gaps between steps).",
  testShare:
    "Test share: the test steps on each push's slowest path, summed, as a share of all the pushes' wait summed. A step counts as a test when its name matches the test pattern; the report lists every step it counted.",
  runnerMinutes:
    "Runner minutes: each job's run time rounded up to a whole minute, as GitHub bills it, over every job and every attempt in the window.",
  reruns: "Re-runs: runs with more than one attempt, and the runner minutes of attempts after the first.",
};

/** Step names that count as tests by default. A step also has to not start like setup or upload. */
export const DEFAULT_TEST_STEP =
  /\b(tests?|testing|pytest|py\.test|vitest|jest|mocha|unittest|specs?|e2e|tox|nox|playwright|cypress|rspec|phpunit|ctest|nextest|junit)\b/i;
export const NOT_A_TEST_STEP =
  /^(post\b|set ?up\b|install|uninstall|fetch|find\b|get\b|download test|upload|download|publish|cache|restore|save|checkout|login|archive|store|collect|report|annotate|summar)/i;

/** A classifier for step names: the default pattern, or a team's own (`--test-steps`), which replaces it whole. */
export function testStepClassifier(custom) {
  if (custom) {
    const re = custom instanceof RegExp ? custom : new RegExp(custom, "i");
    return (name) => re.test(String(name ?? ""));
  }
  return (name) => {
    const n = String(name ?? "").trim();
    return DEFAULT_TEST_STEP.test(n) && !NOT_A_TEST_STEP.test(n);
  };
}

const at = (s) => (s ? Date.parse(s) : Number.NaN);
const seconds = (from, to) => (Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, (to - from) / 1000) : 0);
const attemptOf = (job) => job.run_attempt ?? 1;

/** Conclusions that mean a run never gave the push an answer: such pushes have no wait to measure. */
const NO_ANSWER = new Set(["cancelled", "startup_failure", "action_required", "stale"]);

/** Runs created within this long of a push's first run belong to it; later ones (labels, re-opens) do not. */
export const PUSH_WINDOW_MS = 120_000;
/** A job counts as waited for when it finished at most this long after the next job on the path was created. */
const HANDOFF_SLACK_MS = 5_000;

/** Splits one job's own time into the segments of `DEFINITIONS.path`. A job with no test step is `nontest` whole. */
export function splitJob(job, isTest) {
  const steps = [...(job.steps ?? [])].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  let setup = 0;
  let tests = 0;
  let after = 0;
  let seenTest = false;
  const testSteps = [];
  for (const step of steps) {
    const d = seconds(at(step.started_at), at(step.completed_at));
    if (isTest(step.name)) {
      seenTest = true;
      tests += d;
      testSteps.push(step.name);
    } else if (seenTest) {
      after += d;
    } else {
      setup += d;
    }
  }
  const machine = seconds(at(job.created_at), at(job.started_at));
  if (!seenTest) return { machine, setup: 0, tests: 0, after: 0, nontest: setup, testSteps };
  return { machine, setup, tests, after, nontest: 0, testSteps };
}

/**
 * The chain of jobs that held a push's wait: the job that finished last, then the job it was waiting for (the one
 * that finished last before it was created), and so on back to the start.
 */
export function slowestChain(jobs, start) {
  const done = jobs.filter((j) => Number.isFinite(at(j.completed_at)));
  if (done.length === 0) return [];
  let current = done.reduce((a, b) => (at(b.completed_at) > at(a.completed_at) ? b : a));
  const chain = [current];
  const seen = new Set([current.id]);
  while (at(current.created_at) - start > HANDOFF_SLACK_MS) {
    const created = at(current.created_at);
    // A job waits only for jobs of its own run (`needs`); a job in another workflow finishing then is a coincidence.
    const before = done.filter(
      (j) => !seen.has(j.id) && j.run_id === current.run_id && at(j.completed_at) <= created + HANDOFF_SLACK_MS && at(j.completed_at) > start,
    );
    if (before.length === 0) break;
    current = before.reduce((a, b) => (at(b.completed_at) > at(a.completed_at) ? b : a));
    seen.add(current.id);
    chain.unshift(current);
  }
  return chain;
}

/** The slowest path of a push, split into segments that add up to its wait. */
export function splitPath(chain, start, wait, isTest) {
  const path = { before: 0, machine: 0, setup: 0, tests: 0, after: 0, nontest: 0, other: 0, testSteps: [] };
  if (chain.length === 0) return path;
  path.before = seconds(start, at(chain[0].created_at));
  for (const job of chain) {
    const part = splitJob(job, isTest);
    path.machine += part.machine;
    path.setup += part.setup;
    path.tests += part.tests;
    path.after += part.after;
    path.nontest += part.nontest;
    path.testSteps.push(...part.testSteps);
  }
  const known = path.before + path.machine + path.setup + path.tests + path.after + path.nontest;
  path.other = Math.max(0, wait - known);
  return path;
}

/**
 * Groups runs (each with `jobs`: every attempt) into pushes: runs for one head commit created within
 * `PUSH_WINDOW_MS` of the first. Later runs for the same commit start a group of their own, marked `later`.
 */
export function groupPushes(runs) {
  const byCommit = new Map();
  for (const run of runs) {
    if (!byCommit.has(run.head_sha)) byCommit.set(run.head_sha, []);
    byCommit.get(run.head_sha).push(run);
  }
  const pushes = [];
  for (const [sha, list] of byCommit) {
    list.sort((a, b) => at(a.created_at) - at(b.created_at));
    let group = null;
    for (const run of list) {
      if (!group || at(run.created_at) - group.first > PUSH_WINDOW_MS) {
        group = { sha, runs: [], first: at(run.created_at), later: pushes.some((p) => p.sha === sha) };
        pushes.push(group);
      }
      group.runs.push(run);
    }
  }
  return pushes;
}

/** One push measured: its wait, its slowest path, and the runs it links to. `excluded` says why one was not. */
export function measurePush(push, isTest) {
  if (push.later) return { excluded: "later runs for an already measured commit" };
  const ranTestStep = (run) =>
    (run.jobs ?? []).some((j) => (j.steps ?? []).some((st) => isTest(st.name) && seconds(at(st.started_at), at(st.completed_at)) > 0));
  if (push.runs.some((r) => r.status !== "completed")) return { excluded: "in progress" };
  // A cancelled run that ran tests means the push never got its answer (a newer push superseded it). Other runs
  // with no answer (a bot cancelled, a fork's run awaiting approval) are set aside and the push is measured without them.
  const superseded = push.runs.find((r) => NO_ANSWER.has(r.conclusion) && ranTestStep(r));
  if (superseded) return { excluded: superseded.conclusion === "cancelled" ? "cancelled before tests finished" : superseded.conclusion };
  const runs = push.runs.filter((r) => !NO_ANSWER.has(r.conclusion) && r.conclusion !== "skipped");
  if (runs.length === 0) return { excluded: "no run finished" };
  const jobs = runs.flatMap((r) => (r.jobs ?? []).filter((j) => attemptOf(j) === 1).map((j) => ({ ...j, _run: r })));
  if (!jobs.some((j) => Number.isFinite(at(j.completed_at)))) return { excluded: "no jobs" };
  const start = Math.min(...runs.map((r) => at(r.created_at)).filter(Number.isFinite));
  const chain = slowestChain(jobs, start);
  const last = chain[chain.length - 1];
  const wait = seconds(start, at(last.completed_at));
  const path = splitPath(chain, start, wait, isTest);
  const pr = runs.find((r) => r.pull_requests?.length)?.pull_requests?.[0]?.number ?? null;
  const failed = runs.some((r) => r.conclusion === "failure" || r.conclusion === "timed_out");
  const ranTests = jobs.some((j) => (j.steps ?? []).some((st) => isTest(st.name) && seconds(at(st.started_at), at(st.completed_at)) > 0));
  return {
    sha: push.sha,
    pr,
    ranTests,
    startedAt: new Date(start).toISOString(),
    wait,
    failed,
    path,
    chain: chain.map((j) => ({ name: j.name, workflow: j._run.name, url: j.html_url })),
    lastJob: { name: last.name, url: last.html_url, workflow: last._run.name },
    runUrls: runs.map((r) => r.html_url),
    url: last._run.html_url,
  };
}

/** Billed minutes of one job: its run time rounded up to a whole minute. */
export function billedMinutes(job) {
  const d = seconds(at(job.started_at), at(job.completed_at));
  return d > 0 ? Math.ceil(d / 60) : 0;
}

/**
 * Every figure for a set of pull-request runs.
 * `runs`: workflow runs from GitHub's API, each with `jobs` (every attempt, `filter=all`).
 * `repo`: `{ full_name, private, html_url }`.
 */
export function summarize({ repo, runs, since, until, testSteps, maxRuns }) {
  const isTest = testStepClassifier(testSteps);
  const measured = [];
  const excluded = {};
  for (const push of groupPushes(runs)) {
    const m = measurePush(push, isTest);
    if (m.excluded) excluded[m.excluded] = (excluded[m.excluded] ?? 0) + 1;
    else measured.push(m);
  }
  measured.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

  // The headline counts pushes that ran tests; when none did (the pattern matched nothing), every push counts.
  const tested = measured.filter((p) => p.ranTests);
  const basis = tested.length > 0 ? tested : measured;
  const others = tested.length > 0 ? measured.filter((p) => !p.ranTests) : [];
  const waits = basis.map((p) => p.wait);
  const totalWait = sum(waits);
  const seg = (key) => sum(basis.map((p) => p.path[key]));
  const path = {
    before: seg("before"),
    machine: seg("machine"),
    setup: seg("setup"),
    tests: seg("tests"),
    after: seg("after"),
    nontest: seg("nontest"),
    other: seg("other"),
  };
  const testShare = totalWait > 0 ? path.tests / totalWait : null;

  const countedSteps = new Map();
  for (const p of basis) for (const name of p.path.testSteps) countedSteps.set(name, (countedSteps.get(name) ?? 0) + 1);

  // Every job and attempt, once each, for minutes, machine waits and the slowest jobs.
  const allJobs = new Map();
  for (const run of runs) for (const job of run.jobs ?? []) allJobs.set(job.id, { job, run });
  const firstAttempt = [...allJobs.values()].filter(({ job }) => attemptOf(job) === 1 && job.started_at && job.completed_at);

  const byName = new Map();
  for (const { job, run } of firstAttempt) {
    const key = `${run.name} / ${job.name}`;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push({ d: seconds(at(job.started_at), at(job.completed_at)), url: job.html_url });
  }
  const jobs = [...byName.entries()]
    .map(([name, list]) => ({ name, n: list.length, median: median(list.map((x) => x.d)), p90: percentile(list.map((x) => x.d), 90), url: list[0].url }))
    .sort((a, b) => b.median - a.median);

  const machineWaits = firstAttempt.map(({ job }) => seconds(at(job.created_at), at(job.started_at)));

  let billed = 0;
  let selfHosted = 0;
  const byOs = {};
  const unpriced = {};
  let dollars = 0;
  let testStepSeconds = 0;
  let jobSeconds = 0;
  for (const { job } of allJobs.values()) {
    const minutes = billedMinutes(job);
    const price = runnerPrice(job.labels);
    jobSeconds += seconds(at(job.started_at), at(job.completed_at));
    for (const step of job.steps ?? []) if (isTest(step.name)) testStepSeconds += seconds(at(step.started_at), at(step.completed_at));
    if (price.selfHosted) {
      selfHosted += minutes;
      continue;
    }
    billed += minutes;
    if (price.unknown) {
      unpriced[price.unknown] = (unpriced[price.unknown] ?? 0) + minutes;
      continue;
    }
    byOs[price.os] = (byOs[price.os] ?? 0) + minutes;
    dollars += minutes * price.perMinute;
  }

  const rerunRuns = runs.filter((r) => (r.run_attempt ?? 1) > 1);
  const rerunMinutes = sum([...allJobs.values()].filter(({ job }) => attemptOf(job) > 1).map(({ job }) => billedMinutes(job)));

  const medianPush = itemAtMedian(basis, (p) => p.wait);
  const p90Push = itemAtPercentile(basis, (p) => p.wait, 90);

  return {
    repo: { name: repo.full_name, private: Boolean(repo.private), url: repo.html_url },
    window: { since, until, runsRead: runs.length, maxRuns: maxRuns ?? null },
    pushes: measured,
    excluded,
    wait: {
      n: basis.length,
      basis: tested.length > 0 ? "pushes that ran tests" : "every push",
      others: { n: others.length, median: median(others.map((p) => p.wait)) },
      median: median(waits),
      p90: percentile(waits, 90),
      medianPush: medianPush ? { sha: medianPush.sha, url: medianPush.url, wait: medianPush.wait } : null,
      p90Push: p90Push ? { sha: p90Push.sha, url: p90Push.url, wait: p90Push.wait } : null,
      failedPushes: basis.filter((p) => p.failed).length,
    },
    path,
    testShare,
    testStepsCounted: [...countedSteps.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })),
    testPattern: testSteps ? String(testSteps) : "default",
    jobs,
    machineWait: { median: median(machineWaits), p90: percentile(machineWaits, 90), n: machineWaits.length },
    minutes: {
      billed,
      byOs,
      unpriced,
      selfHosted,
      // GitHub's standard hosted runners cost nothing in public repositories: a dollar figure there would be invented.
      dollars: repo.private ? dollars : null,
      testStepShare: jobSeconds > 0 ? testStepSeconds / jobSeconds : null,
    },
    reruns: { runs: rerunRuns.length, minutes: rerunMinutes },
    definitions: DEFINITIONS,
  };
}

/** The line every report, page and tool in this kit ends on. It reports the past and predicts nothing. */
export function closingLine(summary) {
  if (summary.testShare === null || summary.wait.n === 0) {
    return "No finished pull-request pushes in this window, so there is nothing to measure yet. A 7-day shadow run measures what your own pull requests need.";
  }
  const pct = Math.round(summary.testShare * 100);
  return `Test steps were ${pct}% of pull-request wait over ${summary.wait.n} pushes (measured). How much of that a pull request needs cannot be read from history; a 7-day shadow run measures it on your own pull requests.`;
}
