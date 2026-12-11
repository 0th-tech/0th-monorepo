import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./browser.ts";
import {
  type Session,
  clearSession,
  resumeSession,
  storeSession,
  updateSession,
} from "../src/session.ts";

const HOUR = 3600n;
const now = () => BigInt(Math.floor(Date.now() / 1000));

const session = (expiry: bigint): Session => ({
  address: "0xa",
  deviceKey: { privateKey: "0x1", publicKey: 2n },
  expiry,
  login: {
    jwt: "header.payload.seal",
    randomness: 3n,
    proof: { proof: "cHJvb2Y=", proofFacts: ["0x4"] },
  },
});

beforeEach(() => localStorage.clear());

test("resumeSession returns the stored session", () => {
  storeSession(session(0n));
  assert.deepEqual(resumeSession(), session(0n));

  storeSession(session(now() + 2n * HOUR));
  assert.deepEqual(resumeSession(), session(now() + 2n * HOUR));
});

test("resumeSession removes a session within an hour of its expiry", () => {
  storeSession(session(now() + HOUR));

  assert.equal(resumeSession(), undefined);
  assert.equal(localStorage.length, 0);
});

test("resumeSession removes an unreadable session, or one an older SDK stored", () => {
  const older = { identity: "1", privateKey: "0x1", expiry: "9999999999" };
  for (const text of ["{", JSON.stringify(older)]) {
    localStorage.setItem("0th.session", text);

    assert.equal(resumeSession(), undefined);
    assert.equal(localStorage.length, 0);
  }
});

test("updateSession does nothing after a log-out", () => {
  storeSession(session(0n));
  clearSession();
  updateSession(session(0n));

  assert.equal(resumeSession(), undefined);
});
