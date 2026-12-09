import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { appJwt, installationToken } from "../src/core/app-auth.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });

test("app: the JWT is RS256, issued a minute back, valid under ten minutes, and verifies", () => {
  const now = Date.parse("2026-12-09T00:00:00Z");
  const jwt = appJwt({ appId: 123, privateKeyPem: pem, now });
  const [h, p, sig] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "RS256", typ: "JWT" });
  const payload = JSON.parse(Buffer.from(p, "base64url"));
  assert.equal(payload.iss, "123");
  assert.equal(payload.iat, now / 1000 - 60);
  assert.ok(payload.exp - payload.iat <= 600);
  assert.ok(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, "base64url")));
});

test("app: an installation token is asked for one repository, read-only", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith("/repos/o/r/installation")) return new Response(JSON.stringify({ id: 42 }), { status: 200 });
    if (url.endsWith("/app/installations/42/access_tokens")) return new Response(JSON.stringify({ token: "ghs_test" }), { status: 201 });
    return new Response("{}", { status: 404 });
  };
  const token = await installationToken({ appId: 1, privateKeyPem: pem, repository: "o/r", baseUrl: "https://api.test", fetchImpl });
  assert.equal(token, "ghs_test");
  assert.deepEqual(calls[1].body, { repositories: ["r"], permissions: { actions: "read", metadata: "read" } });
});
