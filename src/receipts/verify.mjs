import { createHash, createPublicKey, verify } from "node:crypto";

/**
 * Checks a Turbo receipt offline: that it was signed with your repository's key and has not changed since.
 *
 * A receipt is JSON with a `signature` block. The signed bytes are the receipt without that block, with keys sorted at
 * every level and no whitespace ("canonical-json-v1"). Numbers keep the exact text they were written with (100.0 stays
 * 100.0), which is why the receipt is read from its text rather than re-serialised from parsed values.
 *
 * The key that matters is yours (the `public-key` your workflow pins), never the one a receipt carries: anyone can sign
 * a receipt with a key of their own.
 */

const FORMAT = "canonical-json-v1";
// The one scheme Turbo receipts declare in their signature block. Named in this file only.
const SCHEME = "ed25519";
const CURVE = "Ed25519";

/** A number exactly as written in the receipt's text. */
class RawNumber {
  constructor(raw) {
    this.raw = raw;
  }
}

/** Parses JSON text, keeping each number's text. Throws on anything that is not JSON. */
export function parseKeepingNumbers(text) {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
  };
  const fail = (what) => {
    throw new SyntaxError(`${what} at character ${i}`);
  };
  function value(depth) {
    if (depth > 64) fail("nesting too deep");
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = {};
      ws();
      if (text[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const key = string();
        ws();
        if (text[i] !== ":") fail("expected a colon");
        i++;
        if (Object.prototype.hasOwnProperty.call(obj, key)) fail("a repeated key");
        obj[key] = value(depth + 1);
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return obj;
        }
        fail("expected a comma or a closing brace");
      }
    }
    if (c === "[") {
      i++;
      const arr = [];
      ws();
      if (text[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return arr;
        }
        fail("expected a comma or a closing bracket");
      }
    }
    if (c === '"') return string();
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return false;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return null;
    }
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 64));
    if (!m) fail("unexpected character");
    i += m[0].length;
    return new RawNumber(m[0]);
  }
  function string() {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("an unfinished string");
    i++;
    return JSON.parse(text.slice(start, i));
  }
  const out = value(0);
  ws();
  if (i !== text.length) fail("text after the JSON");
  return out;
}

/** Keys sorted at every level, no whitespace, numbers as written. */
export function canonical(value) {
  if (value instanceof RawNumber) return value.raw;
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Plain values from a parse that kept number text: for reading a receipt's fields once it has been checked. */
export function plain(value) {
  if (value instanceof RawNumber) return Number(value.raw);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;

/**
 * The verdict on one receipt: `{ valid, reason, digest, receipt }`. `input` is the receipt's text (best) or its parsed
 * object; `publicKeyHex` is your repository's receipt public key (64 hex characters).
 */
export function verifyReceipt(input, publicKeyHex) {
  let parsed;
  try {
    parsed = typeof input === "string" ? parseKeepingNumbers(input) : input;
  } catch (error) {
    return { valid: false, reason: `not JSON (${error.message})` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { valid: false, reason: "not a receipt" };
  const { signature, ...body } = parsed;
  const receipt = plain(body);
  const sig = signature ? plain(signature) : null;
  if (!sig || typeof sig !== "object") return { valid: false, reason: "the receipt carries no signature", receipt };
  if (sig.signed !== FORMAT) return { valid: false, reason: "signed in a format this verifier does not read", receipt };
  if (String(sig.alg ?? "").toLowerCase() !== SCHEME) return { valid: false, reason: "signed with a scheme this verifier does not read", receipt };
  const key = String(publicKeyHex ?? "").trim().toLowerCase();
  if (!HEX64.test(key)) {
    return {
      valid: false,
      reason: "no public key given: pass your repository's receipt public key (64 hex characters); the key inside a receipt proves nothing alone",
      receipt,
    };
  }
  if (String(sig.public_key ?? "").toLowerCase() !== key) return { valid: false, reason: "signed with a different key than yours", receipt };
  const signatureHex = String(sig.sig ?? "").toLowerCase();
  if (!HEX128.test(signatureHex)) return { valid: false, reason: "the signature is malformed", receipt };
  const message = Buffer.from(canonical(body), "utf8");
  const digest = createHash("sha256").update(message).digest("hex");
  let ok = false;
  try {
    const publicKey = createPublicKey({ key: { kty: "OKP", crv: CURVE, x: Buffer.from(key, "hex").toString("base64url") }, format: "jwk" });
    ok = verify(null, message, publicKey, Buffer.from(signatureHex, "hex"));
  } catch {
    ok = false;
  }
  return ok
    ? { valid: true, reason: "signed with your key and unchanged since", digest, receipt }
    : { valid: false, reason: "the signature does not match: the receipt changed after it was signed", digest, receipt };
}

/** Tests a signed receipt says the selection skipped (a count: receipts sign counts, not the skipped names). */
export function skippedCount(receipt) {
  const known = Number(receipt.known_tests);
  const ran = Number(receipt.selection_size ?? receipt.selected);
  return Number.isFinite(known) && Number.isFinite(ran) ? Math.max(0, known - ran) : null;
}
