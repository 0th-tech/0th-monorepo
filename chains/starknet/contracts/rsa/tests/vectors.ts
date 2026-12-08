// TEST ONLY: writes tests/data/vectors.txt, the cases test_vectors.cairo checks:
// - Wycheproof's RSASSA-PKCS1-v1_5 2048-bit SHA-256 vectors, exponent 65537 (tests/data/wycheproof,
//   Apache-2.0, from github.com/C2SP/wycheproof); "acceptable" cases count as invalid, since the
//   check takes only the standard encoding
// - random keys and messages, valid and tampered, judged by Node's own RSA check
// Hints are computed here, independently of Garaga: every reduction is honest, so a case fails
// only because its signature is wrong. Run by `make test`; the output is not committed.
//   node tests/vectors.ts
// Each case, one felt per line: source, id, expected (1 valid, 0 invalid), message as a
// serialized ByteArray, modulus as a Span, hint as a Span
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const DATA = resolve(import.meta.dirname, "data");
const LIMBS = 24;
const RANDOM_KEYS = 8;
const DIGEST_INFO = "3031300d060960864801650304020105000420";

const big = (bytes: Uint8Array) =>
  BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
const hex = (value: bigint) => `0x${value.toString(16)}`;
const shortString = (text: string) => big(Buffer.from(text, "ascii"));

function limbs(value: bigint): bigint[] {
  return Array.from(
    { length: LIMBS },
    (_, i) => (value >> (96n * BigInt(i))) & ((1n << 96n) - 1n),
  );
}

// Full 31-byte words, then the last partial word and its length
function byteArray(bytes: Uint8Array): bigint[] {
  const full = Math.floor(bytes.length / 31);
  const words = Array.from({ length: full }, (_, i) =>
    big(bytes.subarray(31 * i, 31 * i + 31)),
  );
  const rest = bytes.subarray(31 * full);
  return [BigInt(full), ...words, big(rest), BigInt(rest.length)];
}

// 00 01 FF..FF 00 DigestInfo SHA-256(message), 256 bytes
function pkcs1(message: Uint8Array): bigint {
  const tail = DIGEST_INFO + createHash("sha256").update(message).digest("hex");
  return BigInt(`0x0001${"ff".repeat(256 - 3 - tail.length / 2)}00${tail}`);
}

// s, m, then (q, r) for 16 squarings and one multiplication by s
function hint(s: bigint, m: bigint, n: bigint): bigint[] {
  const out = [...limbs(s), ...limbs(m)];
  let x = s;
  for (let i = 0; i < 17; i++) {
    const product = x * (i < 16 ? x : s);
    const r = product % n;
    out.push(...limbs(product / n), ...limbs(r));
    x = r;
  }
  return out;
}

function testCase(
  source: string,
  id: number,
  valid: boolean,
  message: Uint8Array,
  s: bigint,
  n: bigint,
) {
  return [
    shortString(source),
    BigInt(id),
    valid ? 1n : 0n,
    ...byteArray(message),
    BigInt(LIMBS),
    ...limbs(n),
    BigInt(LIMBS * 36),
    ...hint(s, pkcs1(message), n),
  ];
}

type Wycheproof = {
  testGroups: {
    publicKey: { modulus: string; publicExponent: string };
    tests: { tcId: number; msg: string; sig: string; result: string }[];
  }[];
};

const felts: bigint[] = [];
let wycheproof = 0;
const file = `${DATA}/wycheproof/rsa_signature_2048_sha256_test.json`;
for (const group of (JSON.parse(readFileSync(file, "utf8")) as Wycheproof)
  .testGroups) {
  if (group.publicKey.publicExponent !== "010001") continue;
  const n = BigInt(`0x${group.publicKey.modulus}`);
  for (const test of group.tests) {
    const message = Buffer.from(test.msg, "hex");
    felts.push(
      ...testCase(
        "wycheproof",
        test.tcId,
        test.result === "valid",
        message,
        big(Buffer.from(test.sig, "hex")),
        n,
      ),
    );
    wycheproof++;
  }
}

let random = 0;
for (let k = 0; k < RANDOM_KEYS; k++) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const n = big(
    Buffer.from(publicKey.export({ format: "jwk" }).n!, "base64url"),
  );
  // Lengths around SHA-256's 64-byte blocks and ByteArray's 31-byte words
  const message = randomBytes([0, 1, 31, 55, 56, 64, 300, 700][k]!);
  const signature = sign("sha256", message, privateKey);
  // The same message with its first byte changed, or one byte for the empty message
  const other = message.length > 0 ? Buffer.from(message) : Buffer.from([0]);
  other[0]! ^= 1;
  const cases: [Uint8Array, bigint][] = [
    [message, big(signature)],
    [other, big(signature)],
    [message, big(signature) + 1n],
  ];
  for (const [msg, s] of cases) {
    const sig = Buffer.from(s.toString(16).padStart(512, "0"), "hex");
    const valid = s < n && verify("sha256", msg, publicKey, sig);
    felts.push(...testCase("random", random++, valid, msg, s, n));
  }
}

writeFileSync(`${DATA}/vectors.txt`, `${felts.map(hex).join("\n")}\n`);
console.log(`wrote ${wycheproof} Wycheproof and ${random} random cases`);
