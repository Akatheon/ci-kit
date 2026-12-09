import assert from "node:assert/strict";
import { test } from "node:test";
import { billSummary, renderBillHtml } from "../src/bill/bill.mjs";

const job = (id, runId, start, mins, labels, steps = [], attempt = 1) => {
  const s = Date.parse(start);
  return {
    id,
    run_id: runId,
    run_attempt: attempt,
    name: `job ${id}`,
    labels,
    created_at: new Date(s).toISOString(),
    started_at: new Date(s).toISOString(),
    completed_at: new Date(s + mins * 60_000).toISOString(),
    status: "completed", conclusion: "success",
    steps,
  };
};

const step = (name, start, secs) => ({ name, started_at: new Date(Date.parse(start)).toISOString(), completed_at: new Date(Date.parse(start) + secs * 1000).toISOString() });

const runs = [
  {
    id: 1, name: "CI", event: "pull_request", head_sha: "a", created_at: "2026-12-01T10:00:00Z", run_started_at: "2026-12-01T10:00:00Z", status: "completed", conclusion: "success",
    jobs: [job(11, 1, "2026-12-01T10:00:00Z", 10, ["ubuntu-latest"], [step("Run tests", "2026-12-01T10:01:00Z", 480)])],
  },
  {
    id: 2, name: "CI", event: "push", head_sha: "b", created_at: "2026-12-02T10:00:00Z", run_started_at: "2026-12-02T10:00:00Z", status: "completed", conclusion: "success",
    jobs: [job(21, 2, "2026-12-02T10:00:00Z", 4.2, ["macos-latest"]), job(22, 2, "2026-12-02T10:00:00Z", 3, ["self-hosted", "linux"]), job(23, 2, "2026-12-02T11:00:00Z", 2, ["windows-latest"], [], 2)],
  },
];

test("bill: list-price dollars for a private repository, self-hosted not billed, re-runs counted", () => {
  const repo = { full_name: "o/r", private: true, html_url: "https://github.com/o/r" };
  const b = billSummary({ repo, runs, since: "2026-11-30T00:00:00Z", until: "2026-12-07T00:00:00Z", rate: 100 });
  assert.equal(b.billed, 10 + 5 + 2); // whole minutes, rounded up; the self-hosted job is left out
  assert.deepEqual(b.byOs, { Linux: 10, macOS: 5, Windows: 2 });
  assert.equal(Number(b.dollars.toFixed(3)), Number((10 * 0.006 + 5 * 0.062 + 2 * 0.01).toFixed(3)));
  assert.equal(b.rerunMinutes, 2);
  assert.equal(b.pr.pushes, 1);
  assert.ok(b.pr.engineerCost > 0);
  const html = renderBillHtml(b);
  assert.match(html, /at GitHub list price/);
  assert.doesNotMatch(html, /[\u2013\u2014]/);
});

test("bill: a public repository shows minutes, never dollars", () => {
  const repo = { full_name: "o/r", private: false, html_url: "https://github.com/o/r" };
  const b = billSummary({ repo, runs, since: "2026-11-30T00:00:00Z", until: "2026-12-07T00:00:00Z" });
  assert.equal(b.dollars, null);
  assert.equal(b.pr.engineerCost, null);
  assert.match(renderBillHtml(b), /does not bill standard runners/);
});
