// The values a login is made of. They must match chains/starknet/contracts/login_checker, or
// every account moves or every login breaks
import { init, rsa2048Sha256CalldataBuilder } from "garaga";
import { byteArray, encode, hash, num } from "starknet";

export const GOOGLE_ISS = "https://accounts.google.com";
/** Google's current signing keys, as a JWK set */
export const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
/** Google writes its issuer with or without the scheme */
export const GOOGLE_ISSUERS = [GOOGLE_ISS, "accounts.google.com"];
const LIMBS = 24;
const LIMB_BITS = 96n;
// Garaga's hint: s, m, then 17 (quotient, remainder) pairs, 24 limbs each
const HINT_LEN = 2 * LIMBS + 17 * 2 * LIMBS;

/** A Cairo short string literal such as '0th:nonce': its ASCII bytes as one number */
const shortString = encode.utf8ToBigInt;

const fromBase64Url = (text: string) =>
  Uint8Array.fromBase64(text, { alphabet: "base64url" });

/** A Cairo ByteArray as calldata: full 31-byte words, then the last partial word and its length */
export function serializeByteArray(text: string): string[] {
  const { data, pending_word, pending_word_len } =
    byteArray.byteArrayFromString(text);
  return [
    num.toHex(data.length),
    ...data.map(num.toHex),
    num.toHex(pending_word),
    num.toHex(pending_word_len),
  ];
}

/** Fixes the account's address */
export function identity(aud: string, sub: string, salt: bigint): string {
  return hash.computePoseidonHashOnElements([
    shortString("0th:identity"),
    ...serializeByteArray(GOOGLE_ISS),
    ...serializeByteArray(aud),
    ...serializeByteArray(sub),
    salt,
  ]);
}

/**
 * The nonce the browser sends to Google, as lowercase 0x hex. The randomness keeps Google from
 * seeing the device key, so it cannot find the account
 */
export function loginNonce(
  deviceKey: bigint,
  expiry: bigint,
  randomness: bigint,
): string {
  return num.toHex(
    hash.computePoseidonHashOnElements([
      shortString("0th:nonce"),
      deviceKey,
      expiry,
      randomness,
    ]),
  );
}

/** A number as 24 limbs of 96 bits, lowest first */
export function limbs(value: bigint): bigint[] {
  return Array.from(
    { length: LIMBS },
    (_, i) => (value >> (LIMB_BITS * BigInt(i))) & ((1n << LIMB_BITS) - 1n),
  );
}

/** A Google key's name in the registry */
export function keyHash(modulus: bigint): string {
  return hash.computePoseidonHashOnElements(limbs(modulus));
}

export type GoogleKey = { kty?: string; n?: string; e?: string };

/** The modulus of a key the login checker can use: RSA, 2048 bits, exponent 65537 */
export function rsaModulus(key: GoogleKey): bigint {
  if (key.kty !== "RSA" || !key.n) throw new Error("not an RSA public key");
  if (key.e !== "AQAB") throw new Error(`exponent is not 65537: e ${key.e}`);
  const modulus = BigInt(`0x${fromBase64Url(key.n).toHex()}`);
  const bits = modulus.toString(2).length;
  if (bits !== 2048) throw new Error(`key is not 2048 bits: ${bits}`);
  return modulus;
}

/**
 * Google's current signing keys that the login checker can use (RS256, RSA-2048, exponent 65537),
 * as moduli by key id. The others are skipped, so one odd key does not stop the use of the rest
 */
export async function googleKeys(
  url = GOOGLE_KEYS_URL,
): Promise<Map<string, bigint>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
  const { keys } = (await res.json()) as { keys?: unknown };
  if (!Array.isArray(keys)) throw new Error("Google's key set has no keys");
  const usable = new Map<string, bigint>();
  for (const key of keys as (GoogleKey & { kid?: string; alg?: string })[]) {
    try {
      if (key.alg !== "RS256") throw new Error(`alg is not RS256: ${key.alg}`);
      usable.set(String(key.kid), rsaModulus(key));
    } catch (e) {
      const reason = e instanceof Error ? e.message : e;
      console.warn(`Google key ${key?.kid} skipped: ${reason}`);
    }
  }
  if (!usable.size)
    throw new Error("Google serves no key the login checker can use");
  return usable;
}

export type Claims = {
  iss: string;
  aud: string;
  sub: string;
  nonce: string;
  exp: number;
};

/** The letter's claims, unchecked: its seal is checked by the login checker */
export function claims(jwt: string): Claims {
  const [, payload] = jwt.split(".");
  if (payload === undefined) throw new Error("not a JWT");
  const { iss, aud, sub, nonce, exp } = JSON.parse(
    new TextDecoder().decode(fromBase64Url(payload)),
  ) as Record<string, unknown>;
  if (
    typeof iss !== "string" ||
    typeof aud !== "string" ||
    typeof sub !== "string" ||
    typeof nonce !== "string" ||
    typeof exp !== "number"
  ) {
    throw new Error("the letter lacks iss, aud, sub, nonce or exp");
  }
  return { iss, aud, sub, nonce, exp };
}

export type Login = {
  /** The Google ID token */
  jwt: string;
  /** The key that sealed it */
  modulus: bigint;
  salt: bigint;
  deviceKey: bigint;
  /** Unix seconds; 0 for a key that never expires */
  expiry: bigint;
  /** The secret in the letter's nonce */
  randomness: bigint;
};

/**
 * The calldata of LoginChecker.check for this login. Checks the issuer, expiry, nonce and seal here,
 * so most bad logins fail before anyone proves them. Left to the checker: whether the registry
 * knows the key, and its strict JSON (no nested values, no escapes in the claims it reads, no
 * repeated claim)
 */
export async function checkCalldata(login: Login): Promise<string[]> {
  const { jwt, modulus, salt, deviceKey, expiry, randomness } = login;
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("not a JWT");
  const [header, payload, seal] = parts as [string, string, string];
  const { iss, nonce, exp } = claims(jwt);
  if (!GOOGLE_ISSUERS.includes(iss)) throw new Error(`not Google's: ${iss}`);
  // The checker compares exp with an older block's time, so passing here means passing there
  if (exp <= Date.now() / 1000) throw new Error("the letter has expired");
  // As the checker's parse_hex: "0x" then lowercase hex digits
  if (!/^0x[0-9a-f]{1,64}$/.test(nonce)) {
    throw new Error(`the letter's nonce is not lowercase 0x hex: ${nonce}`);
  }
  if (BigInt(nonce) !== BigInt(loginNonce(deviceKey, expiry, randomness))) {
    throw new Error("the letter names another device key");
  }
  const signed = `${header}.${payload}`;
  await init();
  // Throws unless the seal is valid under modulus
  const hint = rsa2048Sha256CalldataBuilder(
    BigInt(`0x${fromBase64Url(seal).toHex()}`),
    new TextEncoder().encode(signed),
    modulus,
    false,
  ).slice(0, HINT_LEN);
  return [
    ...serializeByteArray(signed),
    num.toHex(LIMBS),
    ...limbs(modulus).map(num.toHex),
    num.toHex(HINT_LEN),
    ...hint.map(num.toHex),
    num.toHex(salt),
    num.toHex(deviceKey),
    num.toHex(expiry),
    num.toHex(randomness),
  ];
}
