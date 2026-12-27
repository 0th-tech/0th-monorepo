import { issuerName } from "@0th/sdk";
import { hkdfSync } from "node:crypto";

// A new seed would move every user to a new, empty account, so none is ever created here
export function parseSeed(seed: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(seed)) {
    throw new Error("SALT_SEED must be 32 bytes in hexadecimal");
  }
  return Buffer.from(seed, "hex");
}

// The account address depends on it, so a change here gives every user a new account
export function userSalt(
  seed: Buffer,
  { issuer, clientId }: { issuer: string; clientId: string },
  userId: string,
): string {
  const dapp = `${issuerName(issuer)}|${clientId}`;
  // One byte less than a felt, so the salt always fits in one
  const salt = hkdfSync("sha256", seed, dapp, userId, 31);
  return `0x${Buffer.from(salt).toString("hex")}`;
}
