import {
  type BigNumberish,
  type Call,
  CairoByteArray,
  CairoBytes31,
  CallData,
  hash,
} from "starknet";
import { rsaHint, toLimbs } from "./rsa.ts";

const IDENTITY = CairoBytes31.fromText("0th identity").toHexString();
const ADD_SESSION_KEY = CairoBytes31.fromText("add session key").toHexString();

// What the provider user approves. The randomness stays secret, except from the prover
export type SessionRequest = {
  keyHash: string;
  validUntil: BigNumberish;
  randomness: string;
};

// The provider signs this nonce, and cannot tell which key it names without the randomness
export function loginNonce({
  keyHash,
  validUntil,
  randomness,
}: SessionRequest): string {
  return hash.computePoseidonHashOnElements([
    ADD_SESSION_KEY,
    keyHash,
    validUntil,
    randomness,
  ]);
}

// The account address depends on it, so a change here gives every user a new account
export function identity({
  issuer,
  clientId,
  userId,
  salt,
}: {
  issuer: string;
  clientId: string;
  userId: string;
  salt: string;
}): string {
  return hash.computePoseidonHashOnElements([
    IDENTITY,
    ...issuerFelts(issuer),
    ...textFelts(clientId),
    ...textFelts(userId),
    salt,
  ]);
}

// The modulus is in base64url, as in the provider's key list
export function providerKeyHash(issuer: string, modulus: string): string {
  return hash.computePoseidonHashOnElements([
    ...issuerFelts(issuer),
    ...toLimbs(fromBase64url(modulus)),
  ]);
}

export function proveJwtCall(
  loginChecker: string,
  {
    token,
    modulus,
    salt,
    keyHash,
    validUntil,
    randomness,
  }: SessionRequest & { token: string; modulus: string; salt: string },
): Call {
  const dot = token.lastIndexOf(".");
  const n = fromBase64url(modulus);
  return {
    contractAddress: loginChecker,
    entrypoint: "prove_jwt",
    calldata: CallData.compile({
      signed: CairoByteArray.fromText(token.slice(0, dot)),
      modulus: toLimbs(n),
      hint: rsaHint(fromBase64url(token.slice(dot + 1)), n),
      salt,
      key_hash: keyHash,
      valid_until: validUntil,
      randomness,
    }),
  };
}

// A provider may write its issuer with or without https, and both must give the same account
function issuerFelts(issuer: string): string[] {
  return textFelts(issuer.replace(/^https:\/\//, ""));
}

// Without fromText, starknet.js would read a user id made of digits as a number
function textFelts(text: string): string[] {
  return CairoByteArray.fromText(text).toApiRequest();
}

function fromBase64url(text: string): bigint {
  const bytes = Uint8Array.fromBase64(text, { alphabet: "base64url" });
  return BigInt(`0x${bytes.toHex()}`);
}
