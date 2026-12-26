import { afterEach, expect, test, vi } from "vitest";
import { fetchProviderKeys } from "../src/index.ts";

afterEach(() => void vi.unstubAllGlobals());

const KEYS_URL = "https://provider.test/keys";

function modulus(bits: number) {
  const bytes = new Uint8Array(bits / 8).fill(0xff);
  return bytes.toBase64({ alphabet: "base64url", omitPadding: true });
}

const GOOD = {
  kid: "good",
  kty: "RSA",
  alg: "RS256",
  e: "AQAB",
  n: modulus(2048),
};

// Keys that a provider may publish, but the login checker cannot use
const UNUSABLE = [
  { kid: "elliptic", kty: "EC", alg: "ES256", crv: "P-256", x: "AQ", y: "AQ" },
  { ...GOOD, kid: "other hash", alg: "RS512" },
  { ...GOOD, kid: "other exponent", e: "Aw" },
  { ...GOOD, kid: "short", n: modulus(1024) },
  { ...GOOD, kid: "long", n: modulus(4096) },
];

function serve(keys: object[], status = 200) {
  vi.stubGlobal("fetch", async () => Response.json({ keys }, { status }));
}

test("a key the login checker cannot use is skipped, and does not block the others", async () => {
  serve([...UNUSABLE, GOOD]);

  expect(await fetchProviderKeys(KEYS_URL)).toEqual([
    { id: "good", modulus: GOOD.n },
  ]);
});

test("a key list with no usable key is refused", async () => {
  serve(UNUSABLE);

  await expect(fetchProviderKeys(KEYS_URL)).rejects.toThrow("no usable key");
});

test("an error from the provider is refused", async () => {
  serve([GOOD], 500);

  await expect(fetchProviderKeys(KEYS_URL)).rejects.toThrow("HTTP 500");
});
