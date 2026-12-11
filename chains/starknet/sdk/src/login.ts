import {
  type DeviceKey,
  type LoginConfig,
  startLogin as start,
} from "@0th/sdk";
import { ec } from "starknet";

/** A Stark key pair, the curve the account checks signatures on */
export function newDeviceKey(): DeviceKey {
  const privateKey = `0x${ec.starkCurve.utils.randomPrivateKey().toHex()}`;
  return {
    privateKey,
    publicKey: BigInt(ec.starkCurve.getStarkKey(privateKey)),
  };
}

/** Sends the browser to Google, for a new device key */
export const startLogin = (config: LoginConfig): void =>
  start(config, newDeviceKey());
