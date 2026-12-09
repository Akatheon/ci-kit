import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skippedCount, verifyReceipt } from "./verify.mjs";

/**
 * The verify-on-merge check: every Turbo receipt this workflow run uploaded, checked offline against the repository's
 * public key. It fails when a receipt does not verify, or when none was found (unless told otherwise).
 */

const env = process.env;
const input = (name, fallback = "") => (env[`RECEIPTS_${name}`] ?? "").trim() || fallback;

export function findReceipts(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "receipt.json") out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

export function checkAll(dir, publicKey) {
  return findReceipts(dir).map((file) => {
    const verdict = verifyReceipt(readFileSync(file, "utf8"), publicKey);
    const r = verdict.receipt ?? {};
    return {
      file: relative(dir, file),
      valid: verdict.valid,
      reason: verdict.reason,
      mode: r.mode ?? null,
      known: r.known_tests ?? null,
      ran: r.selection_size ?? r.selected ?? null,
      skipped: verdict.valid ? skippedCount(r) : null,
      missed: Array.isArray(r.missed_failures) ? r.missed_failures.length : null,
      digest: verdict.digest ?? null,
    };
  });
}

/**
 * Valid receipts that record a missed failure. Outside shadow mode the selection was what ran, so the merge waits;
 * in shadow mode every test ran and the failure was already caught, so it is a warning.
 */
export function missedFailures(results) {
  const missed = results.filter((r) => r.valid && r.missed > 0);
  return { blocking: missed.filter((r) => r.mode !== "shadow"), shadowOnly: missed.filter((r) => r.mode === "shadow") };
}

export function renderSummary(results) {
  const n = (x) => (x === null || x === undefined ? "" : Number(x).toLocaleString("en-US"));
  const bad = results.filter((r) => !r.valid);
  const lines = ["### Turbo receipts checked", ""];
  if (results.length === 0) lines.push("**No receipt found** in this run's artifacts.");
  else if (bad.length === 0) lines.push(`**All ${results.length} ${results.length === 1 ? "receipt is" : "receipts are"} signed with your key and unchanged.**${missedFailures(results).blocking.length ? " One or more records a missed failure." : ""}`);
  else lines.push(`**${bad.length} of ${results.length} receipts do not check out.**`);
  lines.push("");
  if (results.length) {
    lines.push("| Receipt | Verdict | Mode | Tests | Selected | Not selected | Missed failures |", "|---|---|---|---:|---:|---:|---:|");
    for (const r of results) lines.push(`| \`${r.file}\` | ${r.valid ? "valid" : `not valid: ${r.reason}`} | ${r.mode ?? ""} | ${n(r.known)} | ${n(r.ran)} | ${n(r.skipped)} | ${n(r.missed)} |`);
    lines.push("");
  }
  lines.push("Checked offline against your repository's public key; one signed receipt per CI job. In shadow mode every test runs and the receipt says what would have been selected. Made with the Akatheon Turbo CI kit.");
  return lines.join("\n");
}

export function main() {
  const dir = resolve(input("DIR", join(env.RUNNER_TEMP || ".", "akatheon-receipts")));
  const results = checkAll(dir, input("PUBLIC_KEY"));
  const summary = renderSummary(results);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary + "\n");
  process.stdout.write(summary + "\n");
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `checked=${results.length}\ninvalid=${results.filter((r) => !r.valid).length}\n`);
  }
  const none = results.length === 0 && input("IF_NONE", "fail") === "fail";
  const invalid = results.some((r) => !r.valid);
  const { blocking, shadowOnly } = missedFailures(results);
  if (none) process.stdout.write("::error title=Turbo receipts::No receipt found in this run's artifacts.\n");
  if (invalid) process.stdout.write("::error title=Turbo receipts::A receipt does not check out against your public key.\n");
  if (blocking.length) process.stdout.write(`::error title=Turbo receipts::A signed receipt records a failure the run's selection missed (${blocking.map((r) => r.file).join(", ")}).\n`);
  if (shadowOnly.length) process.stdout.write(`::warning title=Turbo receipts::In shadow mode every test ran, and a receipt records a failure the selection would have missed (${shadowOnly.map((r) => r.file).join(", ")}).\n`);
  if (none || invalid || blocking.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
