export function fromBase64url(text: string): bigint {
  const bytes = Uint8Array.fromBase64(text, { alphabet: "base64url" });
  return BigInt(`0x${bytes.toHex()}`);
}
