import { sign } from "node:crypto";

/**
 * Signing in as a GitHub App installation, for teams that would rather install an app with read-only Actions access
 * than hand over a personal token. The app's private key is read from a file the caller names, used in memory, and
 * never printed or written; the installation token it buys lasts an hour.
 */

const b64url = (value) => Buffer.from(value).toString("base64url");

/** The app's own short-lived JWT (RS256), as GitHub asks: issued a minute in the past, valid nine minutes. */
export function appJwt({ appId, privateKeyPem, now = Date.now() }) {
  const iat = Math.floor(now / 1000) - 60;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 600, iss: String(appId) }));
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKeyPem).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

/** An installation token for one repository's installation. */
export async function installationToken({ appId, privateKeyPem, repository, baseUrl = process.env.GITHUB_API_URL || "https://api.github.com", fetchImpl = globalThis.fetch }) {
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "akatheon-ci-kit", authorization: `Bearer ${appJwt({ appId, privateKeyPem })}` };
  const found = await fetchImpl(`${baseUrl}/repos/${repository}/installation`, { headers });
  if (!found.ok) throw new Error(`The app is not installed on ${repository} (GitHub answered ${found.status}).`);
  const { id } = await found.json();
  const res = await fetchImpl(`${baseUrl}/app/installations/${id}/access_tokens`, {
    method: "POST",
    headers,
    body: JSON.stringify({ repositories: [repository.split("/")[1]], permissions: { actions: "read", metadata: "read" } }),
  });
  if (!res.ok) throw new Error(`GitHub refused an installation token (${res.status}).`);
  return (await res.json()).token;
}
