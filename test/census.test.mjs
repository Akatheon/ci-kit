import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { censusFromXml, diffCensus, expandGlobs, nodeIdToJUnit, renderDiffMarkdown } from "../src/census/census.mjs";
import { parseJUnit } from "../src/census/junit.mjs";
import { readZip } from "../src/census/zip.mjs";
import { makeZip } from "./helpers/zip.mjs";
import { canonical, parseKeepingNumbers, verifyReceipt } from "../src/receipts/verify.mjs";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const KEY = fixture("receipts/public-key.txt").trim();

test("JUnit: pytest and Vitest reports, with skipped, failed and errored cases", () => {
  const pytest = `<?xml version="1.0"?><testsuites><testsuite name="pytest">
    <testcase classname="tests.test_a.TestB" name="test_ok[x&amp;y]" time="0.1"/>
    <testcase classname="tests.test_a" name="test_skip"><skipped message="no"/></testcase>
    <testcase classname="tests.test_a" name="test_fail"><failure message="boom">trace</failure></testcase>
    <testcase classname="tests.test_a" name="test_error"><error message="x"/></testcase>
  </testsuite></testsuites>`;
  const cases = parseJUnit(pytest);
  assert.deepEqual(
    cases.map((c) => [c.id, c.status]),
    [
      ["tests.test_a.TestB::test_ok[x&y]", "passed"],
      ["tests.test_a::test_skip", "skipped"],
      ["tests.test_a::test_fail", "failed"],
      ["tests.test_a::test_error", "failed"],
    ],
  );
  const vitest = `<testsuites><testsuite name="src/a.test.ts"><testcase classname="src/a.test.ts" name="adds &gt; two numbers" time="0.002"></testcase></testsuite></testsuites>`;
  assert.equal(parseJUnit(vitest)[0].id, "src/a.test.ts::adds > two numbers");
});

test("pytest node ids map to the JUnit ids pytest writes", () => {
  assert.equal(nodeIdToJUnit("tests/a/test_b.py::TestC::test_d[x]"), "tests.a.test_b.TestC::test_d[x]");
  assert.equal(nodeIdToJUnit("tests/test_b.py::test_d"), "tests.test_b::test_d");
  assert.equal(nodeIdToJUnit("src/a.test.ts::adds"), "src/a.test.ts::adds");
});

test("a census compared by name: vanished, newly skipped and added tests", () => {
  const xml = (rows) => `<testsuites>${rows.map(([n, s]) => `<testcase classname="t" name="${n}">${s === "s" ? "<skipped/>" : ""}</testcase>`).join("")}</testsuites>`;
  const base = censusFromXml([xml([["a"], ["b"], ["c"], ["d", "s"]])]);
  const head = censusFromXml([xml([["a"], ["b", "s"], ["e"]])]);
  const diff = diffCensus(base, head);
  assert.equal(diff.verdict, "tests missing");
  assert.deepEqual(diff.vanished, ["t::c"]);
  assert.deepEqual(diff.newlySkipped, ["t::b"]);
  assert.deepEqual(diff.added, ["t::e"]);
  assert.match(renderDiffMarkdown(diff), /2 tests that ran on the base did not run here/);
  assert.equal(diffCensus(base, base).verdict, "every test ran");
  assert.equal(diffCensus(null, head).verdict, "first census");
});

test("a test reported twice keeps its worst result", () => {
  const c = censusFromXml([`<testcase classname="t" name="x"/>`, `<testcase classname="t" name="x"><failure/></testcase>`]);
  assert.equal(c.tests["t::x"], "f");
});

test("receipts: real Turbo receipts verify with the repository's key, from their text", () => {
  for (const name of ["receipts/shadow-1.4.2.json", "receipts/enforce-1.3.json"]) {
    const verdict = verifyReceipt(fixture(name), KEY);
    assert.equal(verdict.valid, true, name);
    assert.match(verdict.digest, /^[0-9a-f]{64}$/);
  }
});

test("receipts: one changed byte, another key, or no key is never valid", () => {
  const text = fixture("receipts/shadow-1.4.2.json");
  assert.equal(verifyReceipt(text.replace('"exit": 0', '"exit": 1'), KEY).valid, false);
  assert.equal(verifyReceipt(text, "a".repeat(64)).valid, false);
  assert.match(verifyReceipt(text, "").reason, /no public key given/);
  assert.equal(verifyReceipt("not json", KEY).valid, false);
});

test("receipts: numbers keep the text they were signed with", () => {
  assert.equal(canonical(parseKeepingNumbers('{"b": 100.0, "a": [1e3, -0.5]}')), '{"a":[1e3,-0.5],"b":100.0}');
  // A parse that rewrites 100.0 as 100 changes the signed bytes.
  assert.equal(verifyReceipt(JSON.parse(fixture("receipts/shadow-1.4.2.json")), KEY).valid, false);
});

test("zip: reads an artifact's entries", () => {
  const entries = readZip(makeZip({ "census.json": '{"tests":{}}', "other.txt": "x" }));
  assert.deepEqual(
    entries.map((e) => [e.name, e.data.toString()]),
    [
      ["census.json", '{"tests":{}}'],
      ["other.txt", "x"],
    ],
  );
});

test("globs find report files", () => {
  const files = expandGlobs(["test/fixtures/**/*.json"]);
  assert.ok(files.includes("test/fixtures/receipts/shadow-1.4.2.json"));
});

