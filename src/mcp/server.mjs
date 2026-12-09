import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { KIT, nextStep } from "../config.mjs";
import { censusFromFiles, diffCensus, renderDiffMarkdown } from "../census/census.mjs";
import { percent } from "../core/format.mjs";
import { closingLine } from "../core/metrics.mjs";
import { verifyReceipt } from "../receipts/verify.mjs";
import { measureRepository } from "../report/generate.mjs";
import { renderMarkdown } from "../report/markdown.mjs";

/**
 * An MCP server over stdio (JSON-RPC, one message a line) for coding agents: why CI is slow and whether every test
 * ran, from measured data. It reads; it changes nothing. Asked to predict a saving, it says why it does not.
 */

const repoArg = { type: "string", description: "The GitHub repository, owner/name or its github.com address." };

export const TOOLS = [
  {
    name: "ci_wait_report",
    description:
      "Where a GitHub repository's pull-request wait went, measured from its own recent GitHub Actions runs: median and slowest-10% wait, the share in test steps on the slowest path, waiting for machines, slowest jobs, runner minutes. Read-only; about one GitHub request per run.",
    inputSchema: {
      type: "object",
      properties: {
        repository: repoArg,
        days: { type: "number", description: "How many days back (default 30)." },
        runs: { type: "number", description: "The most runs to read (default 300)." },
        test_steps: { type: "string", description: "A regular expression for the repository's test step names, when the default misses them." },
      },
      required: ["repository"],
    },
  },
  {
    name: "test_census_diff",
    description:
      "Did every test run? Compares two sets of JUnit XML reports by test name (base, then head) and lists tests that vanished, were newly skipped or are new.",
    inputSchema: {
      type: "object",
      properties: {
        base_reports: { type: "array", items: { type: "string" }, description: "JUnit XML paths or globs from the base run." },
        head_reports: { type: "array", items: { type: "string" }, description: "JUnit XML paths or globs from the run to check." },
      },
      required: ["base_reports", "head_reports"],
    },
  },
  {
    name: "verify_turbo_receipt",
    description:
      "Checks an Akatheon Turbo receipt file offline: signed with the repository's own public key and unchanged since. Returns the verdict and the receipt's signed counts.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The receipt.json file." },
        public_key: { type: "string", description: "The repository's receipt public key, 64 hex characters (not the key inside the receipt)." },
      },
      required: ["path", "public_key"],
    },
  },
  {
    name: "turbo_savings",
    description:
      "For 'how much time would Akatheon Turbo save us?'. It does not predict: history cannot show how many tests a pull request needs. It returns the measured share of pull-request wait spent in test steps (when given a repository) and how a 7-day shadow run measures the rest, with every test still running.",
    inputSchema: { type: "object", properties: { repository: repoArg } },
  },
];

const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

export async function callTool(name, args = {}) {
  switch (name) {
    case "ci_wait_report": {
      const { summary } = await measureRepository(args.repository, { days: args.days, maxRuns: args.runs, testSteps: args.test_steps });
      return text(renderMarkdown(summary));
    }
    case "test_census_diff": {
      const diff = diffCensus(censusFromFiles(args.base_reports ?? []), censusFromFiles(args.head_reports ?? []));
      return text(renderDiffMarkdown(diff));
    }
    case "verify_turbo_receipt": {
      const v = verifyReceipt(readFileSync(args.path, "utf8"), args.public_key);
      const r = v.receipt ?? {};
      return text(
        `${v.valid ? "Valid" : "Not valid"}: ${v.reason}.` +
          (v.valid ? ` Mode ${r.mode}; ${r.known_tests} tests known, ${r.selection_size ?? r.selected} selected; missed failures: ${(r.missed_failures ?? []).length}.` : ""),
        !v.valid,
      );
    }
    case "turbo_savings": {
      const lines = [
        "This does not predict a saving. Which tests a pull request needs cannot be read from CI history, so any number would be a guess.",
      ];
      if (args.repository) {
        const { summary } = await measureRepository(args.repository, {});
        lines.push("", `Measured on ${summary.repo.name}: test steps were ${percent(summary.testShare)} of pull-request wait on the slowest path, over ${summary.wait.n} pushes.`, "", closingLine(summary), "", nextStep(summary.repo.private));
      } else {
        lines.push("", `To measure it: a 7-day shadow run, where every test still runs and each job's summary shows what would have been skipped and whether skipping it would have missed a failure (${KIT.start}).`);
      }
      return text(lines.join("\n"));
    }
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

export async function handle(message) {
  const { id, method, params } = message;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const error = (code, msg) => ({ jsonrpc: "2.0", id, error: { code, message: msg } });
  if (id === undefined || id === null) return null; // a notification: nothing to answer
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "turbo-ci", version: KIT.version },
        instructions: "Read-only CI measurements for GitHub repositories. Report what was measured; never present a saving as predicted.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call":
      try {
        return reply(await callTool(params?.name, params?.arguments ?? {}));
      } catch (e) {
        if (e.code === -32602) return error(-32602, e.message);
        return reply(text(e.message, true));
      }
    default:
      return error(-32601, `Method not found: ${method}`);
  }
}

export function serve(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
      return;
    }
    const answer = await handle(message);
    if (answer) output.write(JSON.stringify(answer) + "\n");
  });
}
