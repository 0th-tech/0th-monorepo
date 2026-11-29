import { poseidon3, poseidon9 } from "poseidon-lite";

export const GOOGLE_ISS = "https://accounts.google.com";

// The circuit's limits, in 31-byte fields: aud up to 93 bytes, sub up to 62
const AUD_FIELDS = 3;
const SUB_FIELDS = 2;

// 31-byte chunks, so each fits a BN254 field element
function pack(text: Uint8Array, fields: number) {
  const bytes = new Uint8Array(31 * fields);
  bytes.set(text);
  return Array.from({ length: fields }, (_, i) =>
    BigInt(`0x${bytes.subarray(i * 31, (i + 1) * 31).toHex()}`),
  );
}

const utf8 = (text: string) => new TextEncoder().encode(text);

// aud and sub as the circuit hashes them. Lengths are in bytes, so "123" and "1230" pack apart
export function packClaims(aud: string, sub: string) {
  const audBytes = utf8(aud);
  const subBytes = utf8(sub);
  if (audBytes.length > 31 * AUD_FIELDS)
    throw new Error(`aud too long: ${aud}`);
  if (subBytes.length > 31 * SUB_FIELDS)
    throw new Error(`sub too long: ${sub}`);
  return {
    aud: pack(audBytes, AUD_FIELDS),
    audLength: BigInt(audBytes.length),
    sub: pack(subBytes, SUB_FIELDS),
    subLength: BigInt(subBytes.length),
  };
}

// Must match the circuit's identity hash: a change moves every account's address
export function identityHash(aud: string, sub: string, salt: bigint) {
  const claims = packClaims(aud, sub);
  return poseidon9([
    ...pack(utf8(GOOGLE_ISS), 1),
    ...claims.aud,
    claims.audLength,
    ...claims.sub,
    claims.subLength,
    salt,
  ]);
}

// The secret hides the session key from the provider, which sees the nonce
export const loginNonce = (
  sessionKey: bigint,
  expiry: bigint,
  secret: bigint,
) => poseidon3([sessionKey, expiry, secret]).toString();

// The payload only: the seal is checked by the server and the circuit
function payload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("not a JWT: expected three parts");
  const json: unknown = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.fromBase64(parts[1]!, { alphabet: "base64url" }),
    ),
  );
  if (typeof json !== "object" || json === null)
    throw new Error("the letter's payload is not an object");
  return json as Record<string, unknown>;
}

// Checked here so a wrong iss, aud or nonce fails before a proof is made
export function claims(jwt: string, clientId: string, nonce: string) {
  const { iss, aud, sub, nonce: sealed } = payload(jwt);
  if (iss !== GOOGLE_ISS) throw new Error(`letter is not Google's: iss ${iss}`);
  if (aud !== clientId)
    throw new Error(`letter is for another app: aud ${aud}`);
  if (typeof sub !== "string") throw new Error("letter has no sub");
  if (sealed !== nonce)
    throw new Error("letter does not name this session key");
  return { aud, sub };
}
