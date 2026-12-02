import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { fetchSalt } from "../src/server.ts";

// A server that answers each request with the status in its path
const server = http
  .createServer((req, res) =>
    res
      .writeHead(Number(req.url!.split("/")[1]))
      .end(JSON.stringify({ error: "why" })),
  )
  .listen(0);
after(() => server.close());

/// Asks the salt from a server that answers status
function salt(status: number) {
  const { port } = server.address() as AddressInfo;
  return fetchSalt(`http://127.0.0.1:${port}/${status}`, "jwt");
}

test("fetchSalt names a refused letter apart from a failed server", async () => {
  await assert.rejects(salt(403), /\/salt refused the letter: why$/);
  await assert.rejects(salt(400), /\/salt refused the request: why$/);
  await assert.rejects(salt(500), /\/salt failed: why$/);
});
