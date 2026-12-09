import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkAll, renderSummary } from "../src/receipts/action.mjs";
import { handle, TOOLS } from "../src/mcp/server.mjs";

const fixtures = new URL("./fixtures/receipts/", import.meta.url).pathname;
const key = readFileSync(join(fixtures, "public-key.txt"), "utf8").trim();

test("verify-receipts: genuine receipts pass, a changed byte fails, the wrong key fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-"));
  for (const name of ["shadow-1.4.2", "enforce-1.3"]) {
    mkdirSync(join(dir, `receipt-${name}`));
    cpSync(join(fixtures, `${name}.json`), join(dir, `receipt-${name}`, "receipt.json"));
  }
  let results = checkAll(dir, key);
  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.valid));
  assert.match(renderSummary(results), /All 2 receipts are signed with your key and unchanged/);

  const file = join(dir, "receipt-enforce-1.3", "receipt.json");
  writeFileSync(file, readFileSync(file, "utf8").replace(/"known_tests":\s*(\d)/, (m, d) => m.replace(d, String((Number(d) + 1) % 10))));
  results = checkAll(dir, key);
  assert.equal(results.filter((r) => !r.valid).length, 1);

  assert.ok(checkAll(dir, "00".repeat(32)).every((r) => !r.valid));
  assert.equal(checkAll(join(dir, "none"), key).length, 0);
});

test("mcp: lists its tools and never predicts a saving", async () => {
  const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.serverInfo.name, "turbo-ci");
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  const savings = await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "turbo_savings", arguments: {} } });
  const text = savings.result.content[0].text;
  assert.match(text, /does not predict/);
  assert.doesNotMatch(text, /\d+\s*%|\bx faster|\d+×/);
  const verify = await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "verify_turbo_receipt", arguments: { path: join(fixtures, "shadow-1.4.2.json"), public_key: key } } });
  assert.match(verify.result.content[0].text, /^Valid/);
  const unknown = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } });
  assert.equal(unknown.error.code, -32602);
});

test("verify-receipts: a missed failure blocks outside shadow mode and warns in shadow mode", async () => {
  const { missedFailures } = await import("../src/receipts/action.mjs");
  const results = [
    { file: "a", valid: true, mode: "run", missed: 1 },
    { file: "b", valid: true, mode: "shadow", missed: 2 },
    { file: "c", valid: true, mode: "run", missed: 0 },
    { file: "d", valid: false, mode: "run", missed: 3 },
  ];
  const { blocking, shadowOnly } = missedFailures(results);
  assert.deepEqual(blocking.map((r) => r.file), ["a"]);
  assert.deepEqual(shadowOnly.map((r) => r.file), ["b"]);
});
