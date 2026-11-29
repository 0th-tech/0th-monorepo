import assert from "node:assert/strict";
import { test } from "node:test";
import { finishLogin } from "../src/login.ts";

const letter = (payload: object) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.e30`;

test("finishLogin refuses a letter for another app before asking the server", async () => {
  const jwt = letter({
    iss: "https://accounts.google.com",
    aud: "another-app",
    sub: "1",
  });

  await assert.rejects(
    finishLogin(
      {
        jwt,
        sessionKey: { privateKey: "0x1", publicKey: 1n },
        expiry: 2n,
        secret: 3n,
      },
      {
        clientId: "this-app",
        serverUrl: "http://unreachable.invalid",
      },
    ),
    /another app/,
  );
});
