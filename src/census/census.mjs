import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { skippedCount } from "../receipts/verify.mjs";
import { parseJUnit } from "./junit.mjs";

/**
 * A census: every test one CI job ran, skipped or failed, by name. Two censuses compared by name say whether every
 * test still ran: none vanished, none newly skipped. Under Turbo enforce, tests that did not run are matched against
 * the job's signed receipt.
 */

const CODE = { passed: "p", failed: "f", skipped: "s" };
const RANK = { f: 3, p: 2, s: 1 };

/** Files matching simple globs (`*`, `**`, `?`), relative to `cwd`. */
export function expandGlobs(patterns, cwd = process.cwd()) {
  const out = new Set();
  for (const raw of patterns.flatMap((p) => String(p).split(/\r?\n/)).map((p) => p.trim()).filter(Boolean)) {
    if (!/[*?]/.test(raw)) {
      out.add(raw);
      continue;
    }
    const parts = raw.split(/[\\/]/);
    const fixed = [];
    while (parts.length && !/[*?]/.test(parts[0])) fixed.push(parts.shift());
    const base = fixed.length ? join(cwd, ...fixed) : cwd;
    const re = new RegExp(
      "^" +
        parts
          .join("/")
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*\*\/?/g, "\u0000")
          .replace(/\*/g, "[^/]*")
          .replace(/\?/g, "[^/]")
          .replace(/\u0000/g, "(?:.*/)?") +
        "$",
    );
    const walk = (dir) => {
      let names;
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (name === "node_modules" || name === ".git") continue;
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else if (re.test(relative(base, full).split(sep).join("/"))) out.add(relative(cwd, full) || full);
      }
    };
    walk(base);
  }
  return [...out].sort();
}

export function censusFromXml(xmlTexts, source = {}) {
  const tests = {};
  let cases = 0;
  for (const xml of xmlTexts) {
    for (const c of parseJUnit(xml)) {
      cases += 1;
      const code = CODE[c.status];
      // A test reported twice (a retry, a second report) keeps its worst result.
      if (!tests[c.id] || RANK[code] > RANK[tests[c.id]]) tests[c.id] = code;
    }
  }
  const values = Object.values(tests);
  return {
    format: "akatheon-test-census-1",
    source,
    totals: {
      tests: values.length,
      ran: values.filter((v) => v !== "s").length,
      failed: values.filter((v) => v === "f").length,
      skipped: values.filter((v) => v === "s").length,
      cases,
    },
    digest: createHash("sha256").update(Object.keys(tests).sort().join("\n")).digest("hex").slice(0, 16),
    tests,
  };
}

export function censusFromFiles(patterns, source = {}, cwd = process.cwd()) {
  const files = expandGlobs(patterns, cwd);
  if (files.length === 0) throw new Error(`No JUnit XML report matched: ${patterns.join(", ")}`);
  const census = censusFromXml(files.map((f) => readFileSync(resolve(cwd, f), "utf8")), source);
  census.reports = files;
  return census;
}

/** pytest's node id (`tests/a/test_b.py::TestC::test_d[x]`) in the JUnit form pytest writes (`tests.a.test_b.TestC::test_d[x]`). */
export function nodeIdToJUnit(nodeId) {
  const parts = String(nodeId).split("::");
  if (parts.length < 2 || !/\.py$/.test(parts[0])) return nodeId;
  const module = parts[0].replace(/\.py$/, "").split("/").join(".");
  const name = parts[parts.length - 1];
  const classes = parts.slice(1, -1);
  return `${[module, ...classes].join(".")}::${name}`;
}

/**
 * The tests of `base` that did not run in `head`, by name, and what accounts for them.
 * `turbo` (optional): `{ verdict, known, selected }`, the job's receipt verdict and its known and selected test lists.
 */
export function diffCensus(base, head, turbo = null) {
  const b = base?.tests ?? {};
  const h = head.tests ?? {};
  const vanished = [];
  const newlySkipped = [];
  for (const [id, code] of Object.entries(b)) {
    if (code === "s") continue;
    if (!(id in h)) vanished.push(id);
    else if (h[id] === "s") newlySkipped.push(id);
  }
  const added = Object.keys(h).filter((id) => !(id in b));

  let accounted = [];
  let removed = [];
  let unaccounted = vanished;
  let turboLine = null;
  if (turbo?.verdict) {
    const v = turbo.verdict;
    const r = v.receipt ?? {};
    const signedSkipped = v.valid ? skippedCount(r) : null;
    if (v.valid) {
      const removedSigned = new Set((r.tests_removed ?? []).map(nodeIdToJUnit));
      const notSelected = new Set([...(turbo.known ?? [])].filter((t) => !(turbo.selected ?? new Set()).has(t)).map(nodeIdToJUnit));
      const listsMatchSignature =
        turbo.known && turbo.selected && turbo.known.size === Number(r.known_tests) && turbo.selected.size === Number(r.selection_size ?? r.selected);
      removed = vanished.filter((id) => removedSigned.has(id));
      accounted = listsMatchSignature ? vanished.filter((id) => !removedSigned.has(id) && notSelected.has(id)) : [];
      unaccounted = vanished.filter((id) => !removed.includes(id) && !accounted.includes(id));
      // The count of skips is signed; the names come from the run's own lists, which must add up to the signed counts.
      if (accounted.length > (signedSkipped ?? 0)) {
        unaccounted = vanished.filter((id) => !removed.includes(id));
        accounted = [];
      }
    }
    turboLine = {
      valid: v.valid,
      reason: v.reason,
      mode: r.mode ?? null,
      known: r.known_tests ?? null,
      ran: r.selection_size ?? r.selected ?? null,
      skippedSigned: signedSkipped,
      missedFailures: Array.isArray(r.missed_failures) ? r.missed_failures.length : null,
    };
  }

  let verdict;
  if (!base) verdict = "first census";
  else if (vanished.length === 0 && newlySkipped.length === 0) verdict = "every test ran";
  else if (unaccounted.length === 0 && newlySkipped.length === 0) verdict = "accounted for";
  else verdict = "tests missing";

  return {
    verdict,
    base: base ? { ...base.totals, source: base.source ?? {} } : null,
    head: { ...head.totals, source: head.source ?? {} },
    vanished,
    newlySkipped,
    added,
    accounted,
    removed,
    unaccounted,
    turbo: turboLine,
  };
}

const list = (ids, max = 50) => {
  const shown = ids.slice(0, max).map((id) => `- \`${id.replace(/`/g, "'")}\``);
  if (ids.length > max) shown.push(`- and ${ids.length - max} more (in the census artifact)`);
  return shown.join("\n");
};

/** The job summary: one line of verdict, a small table, and the names behind it. */
export function renderDiffMarkdown(diff, { title = "Every test ran?" } = {}) {
  const lines = [`### ${title}`, ""];
  const n = (x) => (x ?? 0).toLocaleString("en-US");
  if (diff.verdict === "first census") {
    lines.push(`No earlier census to compare with yet. This run's census (${n(diff.head.tests)} tests, ${n(diff.head.ran)} ran) is saved; the next run on a pull request compares against it.`);
  } else if (diff.verdict === "every test ran") {
    lines.push(`**Every test ran.** ${n(diff.head.ran)} tests ran; none of the ${n(diff.base.ran)} that ran on the base is missing or newly skipped.`);
  } else if (diff.verdict === "accounted for") {
    lines.push(`**Every missing test is accounted for.** ${n(diff.accounted.length)} were skipped by Turbo's selection, within the count its signed receipt gives${diff.removed.length ? `; ${n(diff.removed.length)} were removed by this change, by name in the signed receipt` : ""}.`);
  } else {
    const missing = diff.unaccounted.length + diff.newlySkipped.length;
    lines.push(`**${n(missing)} ${missing === 1 ? "test that ran on the base did" : "tests that ran on the base did"} not run here**, and nothing accounts for ${missing === 1 ? "it" : "them"}.`);
  }
  lines.push("");
  if (diff.base) {
    lines.push("| | Base | This run |", "|---|---:|---:|");
    lines.push(`| Tests | ${n(diff.base.tests)} | ${n(diff.head.tests)} |`);
    lines.push(`| Ran | ${n(diff.base.ran)} | ${n(diff.head.ran)} |`);
    lines.push(`| Skipped | ${n(diff.base.skipped)} | ${n(diff.head.skipped)} |`);
    lines.push(`| Failed | ${n(diff.base.failed)} | ${n(diff.head.failed)} |`);
    lines.push("");
  }
  if (diff.turbo) {
    const t = diff.turbo;
    if (!t.valid) lines.push(`Turbo receipt: not used (${t.reason}).`);
    else if (t.mode === "shadow") lines.push(`Turbo shadow: its signed receipt says ${n(t.ran)} of ${n(t.known)} tests would have run, and every test ran; missed failures: ${n(t.missedFailures)}.`);
    else lines.push(`Turbo receipt: signed with your key and unchanged. It skipped ${n(t.skippedSigned)} of ${n(t.known)} tests by count; missed failures: ${n(t.missedFailures)}.`);
    lines.push("");
  }
  const section = (label, ids) => {
    if (ids.length) lines.push(`<details><summary>${label}: ${n(ids.length)}</summary>\n\n${list(ids)}\n\n</details>`, "");
  };
  section("Missing, not accounted for", diff.unaccounted);
  section("Newly skipped", diff.newlySkipped);
  section("Skipped by Turbo's selection (counted in the signed receipt)", diff.accounted);
  section("Removed by this change (named in the signed receipt)", diff.removed);
  section("New tests", diff.added);
  return lines.join("\n");
}
