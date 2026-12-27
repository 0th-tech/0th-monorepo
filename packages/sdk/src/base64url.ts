export function bytesFromBase64url(text: string): Uint8Array {
  return Uint8Array.fromBase64(text, { alphabet: "base64url" });
}

export function fromBase64url(text: string): bigint {
  return BigInt(`0x${bytesFromBase64url(text).toHex()}`);
}
