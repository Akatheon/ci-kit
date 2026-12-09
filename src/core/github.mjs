import { execFile } from "node:child_process";

/**
 * A small client for api.github.com: read-only GET requests, with pagination and the rate limit kept in view.
 * The token is held in memory for the requests and never printed, logged or written anywhere.
 */

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
  }
}

/**
 * A token for api.github.com, in this order: GH_TOKEN, GITHUB_TOKEN, then the GitHub CLI's own login (`gh auth token`).
 * Returns null when there is none: public repositories can still be read, under GitHub's low anonymous limit.
 */
export async function resolveToken(env = process.env) {
  if (env.GH_TOKEN) return env.GH_TOKEN;
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  return await new Promise((resolve) => {
    execFile("gh", ["auth", "token"], { timeout: 10_000 }, (error, stdout) => {
      const token = error ? "" : String(stdout).trim();
      resolve(token || null);
    });
  });
}

const toNumber = (value) => (value === null || value === undefined || value === "" ? null : Number(value));

/** The URL of the next page in a `link` header, or null. */
export function nextLink(header) {
  if (!header) return null;
  for (const part of header.split(",")) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

export function createClient({ token = null, baseUrl = "https://api.github.com", fetchImpl = globalThis.fetch, userAgent = "akatheon-ci-kit" } = {}) {
  let requests = 0;
  let remaining = null;
  let resetAt = null;

  async function request(pathOrUrl, params) {
    const url = new URL(/^https?:/.test(pathOrUrl) ? pathOrUrl : baseUrl + pathOrUrl);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": userAgent };
    if (token) headers.authorization = `Bearer ${token}`;
    const apiOrigin = new URL(baseUrl).origin;
    let res = await fetchImpl(url, { headers, redirect: "manual" });
    requests += 1;
    remaining = toNumber(res.headers.get("x-ratelimit-remaining"));
    resetAt = toNumber(res.headers.get("x-ratelimit-reset"));
    // Redirects are followed by hand so the token never leaves GitHub's API: an artifact's zip redirects to a signed
    // storage address, which gets no Authorization header (and needs none).
    let current = url;
    for (let hop = 0; hop < 5 && res.status >= 300 && res.status < 400 && res.headers.get("location"); hop += 1) {
      current = new URL(res.headers.get("location"), current);
      const sameApi = current.origin === apiOrigin;
      res = await fetchImpl(current, { headers: sameApi ? headers : { "user-agent": userAgent }, redirect: "manual" });
    }
    if (!res.ok) {
      let message = `GitHub answered ${res.status} for ${url.pathname}`;
      if ((res.status === 403 || res.status === 429) && remaining === 0) {
        message = `GitHub's rate limit for this login is used up until ${new Date((resetAt ?? 0) * 1000).toISOString()}`;
      } else if (res.status === 404) {
        message = `Not found, or not visible to this login: ${url.pathname}`;
      } else if (res.status === 401) {
        message = "GitHub refused the token (401). Sign in again with `gh auth login`, or set GH_TOKEN.";
      }
      throw new GitHubError(message, res.status);
    }
    return res;
  }

  async function get(path, params) {
    const res = await request(path, params);
    return await res.json();
  }

  /** Every item of a paginated list, page by page. `key` names the array in an object response (`workflow_runs`, `jobs`). */
  async function* pages(path, params, key) {
    let next = path;
    let query = params;
    while (next) {
      const res = await request(next, query);
      const body = await res.json();
      yield key ? (body[key] ?? []) : body;
      next = nextLink(res.headers.get("link"));
      query = undefined; // the next link carries the query
    }
  }

  async function all(path, params, key, limit = Infinity) {
    const out = [];
    for await (const page of pages(path, params, key)) {
      for (const item of page) {
        out.push(item);
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  /** The raw bytes at a path (an artifact's zip, for example). */
  async function bytes(path, params) {
    const res = await request(path, params);
    return Buffer.from(await res.arrayBuffer());
  }

  return {
    get,
    pages,
    all,
    bytes,
    authenticated: Boolean(token),
    stats: () => ({ requests, remaining, resetAt }),
  };
}

/** `owner/repo` from `owner/repo`, a github.com URL, or a git remote. */
export function parseRepo(input) {
  const text = String(input ?? "").trim();
  const m =
    text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i) ||
    text.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i) ||
    text.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m) return null;
  return `${m[1]}/${m[2]}`;
}
