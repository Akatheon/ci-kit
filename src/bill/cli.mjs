import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { installationToken } from "../core/app-auth.mjs";
import { createClient, parseRepo, resolveToken } from "../core/github.mjs";
import { readRuns } from "../core/runs.mjs";
import { billSummary, renderBillHtml } from "./bill.mjs";

const CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** Prints the HTML to PDF with a local Chrome, when one is installed. */
function printPdf(htmlPath, pdfPath) {
  const chrome = CHROMES.find((c) => existsSync(c));
  if (!chrome) return false;
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href], { stdio: "ignore", timeout: 60_000 });
  return existsSync(pdfPath);
}

export async function runBill(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      days: { type: "string", default: "30" },
      runs: { type: "string", default: "1000" },
      rate: { type: "string" },
      out: { type: "string" },
      pdf: { type: "boolean", default: false },
      "test-steps": { type: "string" },
      "app-id": { type: "string" },
      "app-key": { type: "string" },
    },
  });
  const fullName = parseRepo(positionals[0]);
  if (!fullName) throw new Error("Give a repository: turbo-ci bill owner/repo");
  // With a GitHub App (--app-id and --app-key, the path of its private key), the bill reads as the app's installation.
  const appId = values["app-id"] ?? process.env.AKATHEON_APP_ID;
  const appKey = values["app-key"] ?? process.env.AKATHEON_APP_KEY_FILE;
  const token = appId && appKey ? await installationToken({ appId, privateKeyPem: readFileSync(appKey, "utf8"), repository: fullName }) : await resolveToken();
  const client = createClient({ token });
  const progress = process.stderr.isTTY ? (d, t) => process.stderr.write(`\rReading: ${d}/${t} runs`) : undefined;
  const data = await readRuns(client, fullName, { days: Number(values.days), maxRuns: Number(values.runs), onProgress: progress });
  if (process.stderr.isTTY) process.stderr.write("\n");
  const bill = billSummary({ ...data, rate: values.rate ? Number(values.rate) : null, testSteps: values["test-steps"] });
  const out = values.out ?? join("ci-bill", `${fullName.replace("/", "-")}.html`);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, renderBillHtml(bill));
  process.stdout.write(`Bill: ${resolve(out)}\n`);
  if (values.pdf) {
    const pdf = out.replace(/\.html?$/, "") + ".pdf";
    process.stdout.write(printPdf(resolve(out), resolve(pdf)) ? `PDF: ${resolve(pdf)}\n` : "No local Chrome found for the PDF: open the HTML and print it.\n");
  }
  if (!bill.repo.private) process.stdout.write("Public repository: standard hosted runners cost nothing here, so the bill shows minutes, not dollars.\n");
}
