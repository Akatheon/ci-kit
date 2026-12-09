import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { createClient } from "../src/core/github.mjs";

const listen = (handler) =>
  new Promise((done) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => done(server));
  });

test("github: the token never follows a redirect off the API (an artifact's signed storage address)", async () => {
  const seen = [];
  const storage = await listen((req, res) => {
    seen.push(`storage ${req.url} auth=${req.headers.authorization ? "yes" : "no"}`);
    res.end("zip bytes");
  });
  const api = await listen((req, res) => {
    seen.push(`api ${req.url} auth=${req.headers.authorization ? "yes" : "no"}`);
    if (req.url.startsWith("/renamed")) {
      res.statusCode = 301;
      res.setHeader("location", "/repos/o/r/actions/artifacts/7/zip");
      return res.end();
    }
    res.statusCode = 302;
    res.setHeader("location", `http://127.0.0.1:${storage.address().port}/blob?sig=abc`);
    res.end();
  });
  try {
    const client = createClient({ token: "test-token", baseUrl: `http://127.0.0.1:${api.address().port}` });
    const body = await client.bytes("/renamed");
    assert.equal(body.toString(), "zip bytes");
    assert.deepEqual(seen, ["api /renamed auth=yes", "api /repos/o/r/actions/artifacts/7/zip auth=yes", "storage /blob?sig=abc auth=no"]);
  } finally {
    api.close();
    storage.close();
  }
});
