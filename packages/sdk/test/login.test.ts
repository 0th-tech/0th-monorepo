import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loginNonce } from "@0th/protocol";
import { page } from "./browser.ts";
import { googleAnswer } from "../src/google.ts";
import {
  keyExpiry,
  loadSession,
  loginProof,
  startLogin,
} from "../src/login.ts";
import { LoginExpired, resumeSession } from "../src/session.ts";

const config = {
  clientId: "client",
  redirectUri: "http://localhost:5173/",
  serverUrl: "http://server",
};
const deviceKey = { privateKey: "0x1", publicKey: 2n };
const proof = { proof: "cHJvb2Y=", proof_facts: ["0x3"] };

/** The browser back from Google, with a letter for the login startLogin began */
function backFromGoogle(state?: string): string {
  const sent = new URL(page.assigned).searchParams;
  const fragment = new URLSearchParams({
    id_token: "header.payload.seal",
    state: state ?? sent.get("state")!,
  });
  page.url = new URL(`http://localhost:5173/#${fragment}`);
  return sent.get("nonce")!;
}

/** The dapp's server: answers each route and counts the calls. /prove answers with proveStatus */
function server(proveStatus = 200): Map<string, number> {
  const calls = new Map<string, number>();
  globalThis.fetch = async (url) => {
    const route = new URL(String(url)).pathname;
    calls.set(route, (calls.get(route) ?? 0) + 1);
    if (route === "/deploy") return Response.json({ address: "0xa" });
    if (proveStatus !== 200)
      return Response.json({ error: "refused" }, { status: proveStatus });
    return Response.json(proof);
  };
  return calls;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  page.url = new URL("http://localhost:5173/");
});

test("a login comes back from Google with the device key its nonce names", () => {
  startLogin({ ...config, lifetimeHours: 2 }, deviceKey);
  const nonce = backFromGoogle();

  const login = googleAnswer()!;
  assert.equal(login.jwt, "header.payload.seal");
  assert.deepEqual(login.deviceKey, deviceKey);
  assert.equal(loginNonce(2n, login.expiry, login.randomness), nonce);
  assert.equal(page.url.hash, "");
  assert.equal(googleAnswer(), undefined);
});

test("googleAnswer refuses a letter for another tab's login", () => {
  startLogin(config, deviceKey);
  backFromGoogle("another");

  assert.throws(googleAnswer, /not from this tab's login/);
});

test("a key lives 2 hours or more, or never expires by default", () => {
  const now = Math.floor(Date.now() / 1000);

  assert.equal(keyExpiry(), 0n);
  assert.ok(Math.abs(Number(keyExpiry(3)) - (now + 3 * 3600)) <= 1);
  assert.throws(() => keyExpiry(1.5), /whole number/);
  // The session would end at once, an hour before the key expires
  assert.throws(() => keyExpiry(1), /2 or more/);
});

test("loadSession deploys the account, proves the login once and keeps both", async () => {
  const calls = server();
  startLogin(config, deviceKey);
  backFromGoogle();

  const session = (await loadSession(config))!;
  assert.equal(session.address, "0xa");
  const proved = await loginProof(session, config.serverUrl);

  assert.deepEqual(proved, {
    proof: proof.proof,
    proofFacts: proof.proof_facts,
  });
  assert.deepEqual(resumeSession()?.login?.proof, proved);
  assert.deepEqual(Object.fromEntries(calls), { "/deploy": 1, "/prove": 1 });
});

test("a letter the server refuses ends the session with LoginExpired", async () => {
  server(403);
  // A key no earlier test proved, as proofs in flight are kept by key
  startLogin(config, { privateKey: "0x1", publicKey: 5n });
  backFromGoogle();

  const session = (await loadSession(config))!;

  await assert.rejects(loginProof(session, config.serverUrl), LoginExpired);
  assert.equal(resumeSession(), undefined);
});
