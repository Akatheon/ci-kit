/**
 * Reads JUnit XML (pytest's --junitxml, Vitest's and Jest's junit reporters, and most others) into test cases:
 * `{ id, status }`, where `id` is `classname::name` and status is passed, failed or skipped.
 */

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decode(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()];
  });
}

function attributes(text) {
  const out = {};
  for (const m of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decode(m[2] ?? m[3] ?? "");
  return out;
}

/** Every test case in one JUnit XML document. */
export function parseJUnit(xml) {
  const cases = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase\s*>)/g;
  for (const m of String(xml).matchAll(re)) {
    const attrs = attributes(m[1]);
    const body = m[3] ?? "";
    let status = "passed";
    if (/<(failure|error)\b/.test(body)) status = "failed";
    else if (/<skipped\b/.test(body)) status = "skipped";
    const name = attrs.name ?? "";
    const classname = attrs.classname ?? attrs.file ?? "";
    if (!name) continue;
    cases.push({ id: classname ? `${classname}::${name}` : name, status, file: attrs.file ?? null, time: attrs.time ? Number(attrs.time) : null });
  }
  return cases;
}
