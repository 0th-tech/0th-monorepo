import { generateKeyPairSync } from "node:crypto";

export function rsaKey(kid: string, modulusLength = 2048) {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength });
  return { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256" };
}

export const served = (keys: object[]) =>
  `data:application/json,${encodeURIComponent(JSON.stringify({ keys }))}`;
