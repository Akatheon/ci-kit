#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { KIT } from "../src/config.mjs";

const HELP = `${KIT.name} ${KIT.version}

Usage:
  turbo-ci wait-report <owner/repo> [--days 30] [--runs 300] [--test-steps <regex>] [--out <file.html>] [--json] [--md]
      Where pull-request wait went, measured from the repository's own GitHub Actions runs. Read-only.
  turbo-ci census <junit.xml>... [--out census.json]
      The list of tests a run ran, skipped and failed, from JUnit XML reports.
  turbo-ci census-diff <base.json> <head.json> [--md]
      Which tests vanished, were newly skipped or changed count between two censuses.
  turbo-ci verify-receipt <receipt.json> --public-key <hex>
      Checks a Turbo receipt's signature against your repository's public key, offline.
  turbo-ci bill <owner/repo> [--days 30] [--out <file.html>] [--pdf]
      A one-page CI bill for a private repository, at GitHub's list price.
  turbo-ci index <list.json> [--out index.json]
      Measured pull-request wait for a list of public repositories.

GitHub access: GH_TOKEN, GITHUB_TOKEN, or your GitHub CLI login (gh auth login). The token is never printed or stored.
`;

const [command, ...rest] = process.argv.slice(2);

function opts(spec) {
  return parseArgs({ args: rest, allowPositionals: true, options: spec });
}

function progress(label) {
  if (!process.stderr.isTTY) return undefined;
  return (done, total) => process.stderr.write(`\r${label}: ${done}/${total} runs read`);
}

function write(file, text) {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, text);
}

async function main() {
  switch (command) {
    case "wait-report": {
      const { values, positionals } = opts({
        days: { type: "string", default: "30" },
        runs: { type: "string", default: "300" },
        "test-steps": { type: "string" },
        out: { type: "string" },
        json: { type: "boolean", default: false },
        md: { type: "boolean", default: false },
      });
      if (!positionals[0]) throw new Error("Give a repository: turbo-ci wait-report owner/repo");
      const { measureRepository } = await import("../src/report/generate.mjs");
      const { renderHtml } = await import("../src/report/html.mjs");
      const { renderMarkdown } = await import("../src/report/markdown.mjs");
      const { summary, requests } = await measureRepository(positionals[0], {
        days: Number(values.days),
        maxRuns: Number(values.runs),
        testSteps: values["test-steps"],
        onProgress: progress("Reading"),
      });
      if (process.stderr.isTTY) process.stderr.write("\n");
      if (values.json) {
        process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
        return;
      }
      const out = values.out ?? join("ci-wait-report", `${summary.repo.name.replace("/", "-")}.html`);
      write(out, renderHtml(summary));
      process.stdout.write(renderMarkdown(summary) + "\n\n");
      process.stdout.write(`Report: ${resolve(out)} (${requests.requests} GitHub requests; ${requests.remaining ?? "?"} left this hour)\n`);
      return;
    }
    case "census": {
      const { values, positionals } = opts({ out: { type: "string" } });
      const { censusFromFiles } = await import("../src/census/census.mjs");
      const census = censusFromFiles(positionals);
      const text = JSON.stringify(census, null, 2) + "\n";
      if (values.out) write(values.out, text);
      else process.stdout.write(text);
      return;
    }
    case "census-diff": {
      const { values, positionals } = opts({ md: { type: "boolean", default: false } });
      const { diffCensus, renderDiffMarkdown } = await import("../src/census/census.mjs");
      const [base, head] = positionals.map((p) => JSON.parse(readFileSync(p, "utf8")));
      const diff = diffCensus(base, head);
      process.stdout.write(values.md ? renderDiffMarkdown(diff) + "\n" : JSON.stringify(diff, null, 2) + "\n");
      return;
    }
    case "verify-receipt": {
      const { values, positionals } = opts({ "public-key": { type: "string" } });
      const { verifyReceipt } = await import("../src/receipts/verify.mjs");
      // The text, not a parse of it: a parse would rewrite numbers such as 100.0 and break the signature.
      const verdict = verifyReceipt(readFileSync(positionals[0], "utf8"), values["public-key"]);
      process.stdout.write(`${verdict.valid ? "valid" : "NOT valid"}: ${verdict.reason}\n`);
      process.exitCode = verdict.valid ? 0 : 1;
      return;
    }
    case "bill": {
      const { runBill } = await import("../src/bill/cli.mjs");
      await runBill(rest);
      return;
    }
    case "index": {
      const { runIndex } = await import("../src/index/cli.mjs");
      await runIndex(rest);
      return;
    }
    case undefined:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return;
    default:
      throw new Error(`Unknown command: ${command}\n\n${HELP}`);
  }
}

main().catch((error) => {
  process.stderr.write(`\n${error.message}\n`);
  process.exitCode = 1;
});
