import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { Refusal, serve } from "../src/serve.ts";

const server = await serve(
  {
    "/echo": async (body) => body,
    "/refuse": async () => {
      throw new Refusal(403, "letter refused");
    },
    "/fail": async () => {
      throw new Error("prover crashed");
    },
  },
  0,
);
after(() => server.close());

/** Sends body to the route and returns the status and the decoded answer */
async function post(route: string, body: string, method = "POST") {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    body,
  });
  const text = await res.text();
  return { status: res.status, answer: text && JSON.parse(text) };
}

test("serve answers 200 with the route's value", async () => {
  assert.deepEqual(await post("/echo", '{"jwt":"x"}'), {
    status: 200,
    answer: { jwt: "x" },
  });
});

test("serve answers 400 for a body that is not a JSON object", async () => {
  assert.equal((await post("/echo", "{")).status, 400);
  assert.equal((await post("/echo", "[]")).status, 400);
  assert.equal((await post("/echo", "null")).status, 400);
});

test("serve answers 413 for a body over 16 KB", async () => {
  const body = JSON.stringify({ jwt: "x".repeat(16 * 1024) });

  assert.equal((await post("/echo", body)).status, 413);
});

test("serve answers 404 for an unknown route and 405 for another method", async () => {
  assert.equal((await post("/other", "{}")).status, 404);
  assert.equal((await post("/echo", "{}", "PUT")).status, 405);
});

test("serve answers a refusal with its status", async () => {
  assert.deepEqual(await post("/refuse", "{}"), {
    status: 403,
    answer: { error: "letter refused" },
  });
});

test("serve answers 500 for any other error, without its details", async () => {
  assert.deepEqual(await post("/fail", "{}"), {
    status: 500,
    answer: { error: "server failed" },
  });
});
