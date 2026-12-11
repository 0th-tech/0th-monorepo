import {
  type DeviceKey,
  type LoginConfig,
  startLogin as start,
} from "@0th/sdk";
import { ec } from "starknet";

export function newDeviceKey(): DeviceKey {
  const privateKey = `0x${ec.starkCurve.utils.randomPrivateKey().toHex()}`;
  return {
    privateKey,
    publicKey: BigInt(ec.starkCurve.getStarkKey(privateKey)),
  };
}

export const startLogin = (config: LoginConfig): void =>
  start(config, newDeviceKey());
