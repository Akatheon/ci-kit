import assert from "node:assert/strict";
import { test } from "node:test";
import { GITHUB_LIST_CAP, listRuns, readRuns } from "../src/core/runs.mjs";

/** A stand-in client: `total` runs, one a minute back from `until`, listed newest first, at most 1,000 a query. */
function fakeClient(total, until) {
  const runs = Array.from({ length: total }, (_, i) => ({ id: i + 1, created_at: new Date(until.getTime() - i * 60_000).toISOString(), jobs: [] }));
  const queries = [];
  return {
    queries,
    get: async () => ({ full_name: "o/r", private: true, html_url: "https://github.com/o/r" }),
    all: async (path, params, key, limit) => {
      if (key === "jobs") return [];
      queries.push(params.created);
      const [from, to] = params.created.split("..");
      const hits = runs.filter((r) => r.created_at >= from && r.created_at <= to).slice(0, GITHUB_LIST_CAP);
      return hits.slice(0, limit);
    },
  };
}

test("runs: a window with more than 1,000 runs is read in steps, with no run twice", async () => {
  const until = new Date("2026-12-09T00:00:00Z");
  const client = fakeClient(2500, until);
  const runs = await listRuns(client, "o/r", { since: new Date(until.getTime() - 30 * 86_400_000), until, maxRuns: 5000 });
  assert.equal(runs.length, 2500);
  assert.equal(new Set(runs.map((r) => r.id)).size, 2500);
  assert.ok(client.queries.length >= 3);
});

test("runs: when the cap stops the read first, the span reported is the one the runs cover", async () => {
  const until = new Date("2026-12-09T00:00:00Z");
  const data = await readRuns(fakeClient(2500, until), "o/r", { days: 30, maxRuns: 400, now: until });
  assert.equal(data.runs.length, 400);
  assert.equal(data.capped, true);
  assert.equal(data.since, new Date(until.getTime() - 399 * 60_000).toISOString());
  assert.equal(data.requestedSince, new Date(until.getTime() - 30 * 86_400_000).toISOString());

  const all = await readRuns(fakeClient(50, until), "o/r", { days: 30, maxRuns: 400, now: until });
  assert.equal(all.capped, false);
  assert.equal(all.since, all.requestedSince);
});
