import {
  type LoginConfig,
  type SessionKey,
  startLogin as startCoreLogin,
} from "@0th/sdk";
import { ec, encode } from "starknet";

// A Stark key pair: the curve the account checks signatures on
export function newSessionKey(): SessionKey {
  const privateKey = encode.addHexPrefix(
    encode.buf2hex(ec.starkCurve.utils.randomPrivateKey()),
  );
  return {
    privateKey,
    publicKey: BigInt(ec.starkCurve.getStarkKey(privateKey)),
  };
}

export const startLogin = (config: LoginConfig) =>
  startCoreLogin(config, newSessionKey());
