import assert from "node:assert/strict";
import { test } from "node:test";
import { billedMinutes, closingLine, groupPushes, measurePush, summarize, testStepClassifier } from "../src/core/metrics.mjs";
import { runnerPrice } from "../src/core/pricing.mjs";
import { median, percentile } from "../src/core/stats.mjs";

// Synthetic runs shaped like GitHub's API, for the arithmetic only. No figure here is a measurement.
const T = (s) => new Date(Date.UTC(2026, 11, 1, 12, 0, s)).toISOString();
let ids = 1;
function job(runId, name, created, started, completed, steps = [], extra = {}) {
  return {
    id: ids++,
    run_id: runId,
    run_attempt: 1,
    name,
    created_at: T(created),
    started_at: T(started),
    completed_at: T(completed),
    labels: ["ubuntu-latest"],
    html_url: `https://github.com/o/r/actions/runs/${runId}/job/${name}`,
    steps: steps.map(([n, a, b], i) => ({ number: i + 1, name: n, started_at: T(a), completed_at: T(b) })),
    ...extra,
  };
}
function run(id, sha, created, jobs, extra = {}) {
  return { id, name: "CI", head_sha: sha, created_at: T(created), status: "completed", conclusion: "success", run_attempt: 1, html_url: `https://github.com/o/r/actions/runs/${id}`, pull_requests: [{ number: 7 }], jobs, ...extra };
}

test("stats: median and nearest-rank percentile", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(median([]), null);
});

test("test steps: default pattern, exclusions, and a team's own pattern", () => {
  const isTest = testStepClassifier();
  assert.equal(isTest("Run unit tests"), true);
  assert.equal(isTest("pytest"), true);
  assert.equal(isTest("Upload test results"), false);
  assert.equal(isTest("Install test dependencies"), false);
  assert.equal(isTest("Post Run tests"), false);
  assert.equal(isTest("Build"), false);
  const custom = testStepClassifier("^check$");
  assert.equal(custom("check"), true);
  assert.equal(custom("Run unit tests"), false);
});

test("the slowest path follows `needs` inside one run and adds up to the wait", () => {
  const a = job(1, "lint", 2, 4, 30, [["Set up job", 4, 5], ["Lint", 5, 30]]);
  const b = job(1, "test", 2, 10, 300, [["Set up job", 10, 12], ["Install", 12, 60], ["Run tests", 60, 290], ["Upload test results", 290, 299]]);
  const c = job(1, "gate", 300, 303, 305, [["Set up job", 303, 304], ["Check", 304, 305]]);
  // Another workflow's job that happens to finish when `gate` is created: never on the path.
  const other = job(2, "label", 1, 2, 300, [["Label", 2, 300]]);
  const pushes = groupPushes([run(1, "abc", 0, [a, b, c]), run(2, "abc", 1, [other], { name: "Bots" })]);
  assert.equal(pushes.length, 1);
  const m = measurePush(pushes[0], testStepClassifier());
  assert.deepEqual(m.chain.map((j) => j.name), ["test", "gate"]);
  assert.equal(m.wait, 305);
  const p = m.path;
  assert.equal(p.tests, 230);
  assert.equal(Math.round(p.before + p.machine + p.setup + p.tests + p.after + p.nontest + p.other), 305);
  assert.equal(m.ranTests, true);
});

test("runs started later for the same commit (a label) are not part of its wait", () => {
  const first = run(1, "abc", 0, [job(1, "test", 0, 1, 100, [["Run tests", 1, 100]])]);
  const later = run(2, "abc", 3600, [job(2, "label", 3600, 3601, 3610, [["Label", 3601, 3610]])], { name: "Labels" });
  const s = summarize({ repo: { full_name: "o/r", private: false }, runs: [first, later], since: T(0), until: T(4000) });
  assert.equal(s.wait.n, 1);
  assert.equal(s.wait.median, 100);
  assert.equal(s.excluded["later runs for an already measured commit"], 1);
});

test("a push whose test run was cancelled is left out; a cancelled bot run is set aside", () => {
  const tests = (id, sha, conclusion) => run(id, sha, 0, [job(id, "test", 0, 1, 50, [["Run tests", 1, 50]])], { conclusion });
  const bot = (id, sha) => run(id, sha, 1, [job(id, "bot", 1, 2, 3, [["Review", 2, 3]])], { conclusion: "cancelled", name: "Bots" });
  const s = summarize({
    repo: { full_name: "o/r", private: false },
    runs: [tests(1, "a", "cancelled"), tests(2, "b", "success"), bot(3, "b")],
    since: T(0),
    until: T(100),
  });
  assert.equal(s.wait.n, 1);
  assert.equal(s.excluded["cancelled before tests finished"], 1);
});

test("billed minutes round each job up; dollars only for private repositories", () => {
  assert.equal(billedMinutes(job(1, "x", 0, 0, 61)), 2);
  assert.equal(billedMinutes(job(1, "x", 0, 0, 60)), 1);
  assert.deepEqual(runnerPrice(["ubuntu-latest"]), { os: "Linux", perMinute: 0.006 });
  assert.deepEqual(runnerPrice(["self-hosted", "linux"]), { selfHosted: true });
  assert.ok(runnerPrice(["ubuntu-latest-16-cores"]).unknown);
  const runs = [run(1, "a", 0, [job(1, "test", 0, 0, 120, [["Run tests", 0, 120]])])];
  assert.equal(summarize({ repo: { full_name: "o/r", private: false }, runs, since: T(0), until: T(200) }).minutes.dollars, null);
  const priv = summarize({ repo: { full_name: "o/r", private: true }, runs, since: T(0), until: T(200) });
  assert.equal(priv.minutes.billed, 2);
  assert.equal(priv.minutes.dollars, 0.012);
});

test("the closing line reports the past and predicts nothing", () => {
  const runs = [run(1, "a", 0, [job(1, "test", 0, 0, 100, [["Set up job", 0, 50], ["Run tests", 50, 100]])])];
  const line = closingLine(summarize({ repo: { full_name: "o/r", private: false }, runs, since: T(0), until: T(200) }));
  assert.match(line, /^Test steps were 50% of pull-request wait over 1 pushes \(measured\)\./);
  assert.doesNotMatch(line, /\bsav(e|ing)|\bwould\b|\bcould\b|faster/i);
});
