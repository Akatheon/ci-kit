#!/usr/bin/env node
/**
 * What this repository never says, checked before every commit and release.
 *
 * - Sealed terms: words that would say how Turbo works inside, earlier names, people and places. They are kept as
 *   digests in `sealed.json` (the first 32 hex characters of a digest of the lowercased term, its length and its group),
 *   so this repository never spells them. To add one, append its digest; never its text.
 * - The receipt signature scheme is named in one file only: the verifier that has to know it.
 * - No em or en dashes anywhere. One signed receipt per CI job, never per test. Role addresses only.
 */
import { hash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
// The digests are kept out of the repository (see .gitignore): run the guard where the list is, before every release.
const sealedPath = join(root, "scripts/sealed.json");
const sealed = existsSync(sealedPath) ? JSON.parse(readFileSync(sealedPath, "utf8")) : [];
if (!sealed.length) console.warn("guard: no sealed list here (scripts/sealed.json), so sealed terms were not checked.");
const byLength = new Map();
for (const [digest, length, group] of sealed) {
  if (!byLength.has(length)) byLength.set(length, new Map());
  byLength.get(length).set(digest, group);
}

/** Where a sealed group may appear: code that computes digests needs the hash function's name, and prints nothing. */
const ALLOWED = {
  "hash-name": ["src/receipts/verify.mjs", "src/census/census.mjs", "src/core/app-auth.mjs", "test/app-auth.test.mjs"],
};
const SCHEME_FILES = new Set(["src/receipts/verify.mjs"]);
const SCHEME = /\b(ed25519)\b/gi;
const ADDRESSES = new Set(["hello@akatheon.com", "200717486+beaveriseinc@users.noreply.github.com"]);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const PER_TEST_RECEIPT = /\b(?:receipts? per (?:skipped )?test|a (?:signed )?receipt for (?:every|each) (?:skipped )?(?:test|skip)|proof per skip|skip receipts?)\b/gi;
const EXT = new Set([".mjs", ".js", ".md", ".json", ".yml", ".yaml", ".html", ".txt", ".svg"]);
const SKIP = new Set(["node_modules", ".git", "sealed.json", "ci-wait-report"]);

function walk(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return [path];
  return readdirSync(path).flatMap((name) => (SKIP.has(name) ? [] : walk(join(path, name))));
}

const isWord = (c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9");
function sealedHits(text) {
  const t = text.toLowerCase().replace(/\s+/g, " ");
  const hits = [];
  for (let i = 0; i < t.length; i++) {
    if (i > 0 && isWord(t[i - 1]) && isWord(t[i])) continue;
    for (const [length, digests] of byLength) {
      const end = i + length;
      if (end > t.length) continue;
      if (end < t.length && isWord(t[end]) && isWord(t[end - 1])) continue;
      const group = digests.get(hash("sha256", t.slice(i, end), "hex").slice(0, 32));
      if (group) hits.push({ at: i, group });
    }
  }
  return hits;
}
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

const problems = [];
const files = walk(root).filter((f) => EXT.has(extname(f)));
for (const file of files) {
  const name = relative(root, file);
  if (name === "scripts/guard.mjs") continue;
  const text = readFileSync(file, "utf8");
  // Receipts kept as test data are signed bytes: they cannot be edited, so they are read for sealed terms only.
  const fixture = name.startsWith("test/fixtures/receipts/");
  for (const hit of sealedHits(text)) {
    if (ALLOWED[hit.group]?.includes(name)) continue;
    problems.push(`${name}: sealed term (${hit.group})`);
  }
  if (fixture) continue;
  for (const m of text.matchAll(/[–—]/g)) problems.push(`${name}:${lineOf(text, m.index)}  dash (use a comma, colon, period or parentheses)`);
  if (!SCHEME_FILES.has(name) && !name.startsWith("test/")) for (const m of text.matchAll(SCHEME)) problems.push(`${name}:${lineOf(text, m.index)}  the signature scheme named outside the verifier`);
  for (const m of text.matchAll(PER_TEST_RECEIPT)) problems.push(`${name}:${lineOf(text, m.index)}  per-test receipt wording: ${m[0]}`);
  for (const m of text.matchAll(EMAIL)) if (!ADDRESSES.has(m[0].toLowerCase())) problems.push(`${name}:${lineOf(text, m.index)}  address outside the role addresses`);
}

if (problems.length) {
  console.error(`guard: ${problems.length} problem${problems.length === 1 ? "" : "s"} in ${files.length} files\n`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`guard: ${files.length} files read; no sealed term, no dash, the scheme named only in the verifier, role addresses only.`);
