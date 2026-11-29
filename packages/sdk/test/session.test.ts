import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { resumeSession, storeSession } from "../src/session.ts";
import { stored } from "./storage.ts";

const HOUR = 3600n;
const now = () => BigInt(Math.floor(Date.now() / 1000));

const session = (expiry: bigint) => ({
  identity: 1n,
  privateKey: "0x2",
  expiry,
  proof: ["3", "4"],
});

beforeEach(() => stored.clear());

test("resumeSession returns the stored session", () => {
  const live = session(now() + HOUR);
  storeSession(live);

  assert.deepEqual(resumeSession(), live);
});

test("resumeSession removes an expired session", () => {
  storeSession(session(now() - HOUR));

  assert.equal(resumeSession(), undefined);
  assert.equal(stored.size, 0);
});

test("resumeSession removes an unreadable session", () => {
  stored.set("0th.session", "{");

  assert.equal(resumeSession(), undefined);
  assert.equal(stored.size, 0);
});
