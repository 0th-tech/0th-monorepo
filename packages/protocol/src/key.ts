import { poseidon12 } from "poseidon-lite";

export type ProviderKey = { kty?: string; n?: string; e?: string };

// The modulus of a key the login circuit can check: RSA, 2048 bits, exponent 65537
export function rsaModulus(key: ProviderKey) {
  if (key.kty !== "RSA" || !key.n) throw new Error("not an RSA public key");
  if (key.e !== "AQAB") throw new Error(`exponent is not 65537: e ${key.e}`);
  const modulus = BigInt(
    `0x${Uint8Array.fromBase64(key.n, { alphabet: "base64url" }).toHex()}`,
  );
  const bits = modulus.toString(2).length;
  if (bits !== 2048) throw new Error(`key is not 2048 bits: ${bits}`);
  return modulus;
}

// A provider key's ID in the registry: the Poseidon hash of its modulus and size in bytes
export function keyHash(key: ProviderKey) {
  const modulus = rsaModulus(key);
  // Each field element is 192 bits of the modulus, lowest first: the circuit's 64-bit limbs packed 3 at a time
  const elements = Array.from(
    { length: 11 },
    (_, i) => (modulus >> BigInt(192 * i)) & (2n ** 192n - 1n),
  );
  return poseidon12([...elements, 256n]);
}
