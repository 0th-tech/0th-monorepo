// The dapp's server: it gives each user their salt and funded account, and proves their logins
import type { Server } from "node:http";
import {
  GOOGLE_KEYS_URL,
  checkCalldata,
  identity,
  rsaModulus,
} from "@0th/protocol";
import { type JWTVerifyGetKey, createRemoteJWKSet, exportJWK } from "jose";
import { Account, RpcProvider, constants, num } from "starknet";
import { accountDeployer } from "./deploy.ts";
import { type ServerAccount, prove } from "./prove.ts";
import { readLetter, saltFrom } from "./salt.ts";
import { type Body, Refusal, serve } from "./serve.ts";

export type ServerConfig = {
  /** 32 secret bytes; every account's address depends on them */
  seed: Uint8Array;
  /** The dapp's Google OAuth client. Letters made for another client are refused */
  clientId: string;
  /** The LoginChecker the dapp's accounts trust */
  loginChecker: string;
  accountClass: string;
  rpcUrl: string;
  proverUrl: string;
  /** Funded: it deploys and funds new accounts */
  account: ServerAccount;
  /** Google's keys, unless they are fetched from Google */
  keys?: JWTVerifyGetKey;
};

const FELT = { limit: constants.PRIME, type: "a field element" };
const U64 = { limit: 2n ** 64n, type: "a u64" };

/** A number given in a request as a hex or decimal string */
function number(
  body: Body,
  name: string,
  { limit, type }: { limit: bigint; type: string },
): bigint {
  const value = body[name];
  if (
    typeof value !== "string" ||
    !/^(0x[0-9a-f]{1,64}|\d{1,78})$/i.test(value) ||
    BigInt(value) >= limit
  )
    throw new Refusal(400, `${name} must be ${type}, as a string`);
  return BigInt(value);
}

function letter(body: Body): string {
  if (typeof body.jwt !== "string")
    throw new Refusal(400, "jwt must be a string");
  return body.jwt;
}

/**
 * POST /salt {jwt} → {salt}: the user's salt, for a letter Google made for this dapp.
 * POST /deploy {jwt} → {address}: the user's account. The first call deploys and funds it.
 * POST /prove {jwt, device_key, expiry, randomness} → {proof, proof_facts}: the login's proof.
 * It answers once a transaction can carry the proof, after 20-40 s
 */
export async function startServer(
  config: ServerConfig,
  port: number,
): Promise<Server> {
  if (config.seed.length !== 32) throw new Error("the seed must be 32 bytes");
  const keys = config.keys ?? createRemoteJWKSet(new URL(GOOGLE_KEYS_URL));
  const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
  const salt = (sub: string) => saltFrom(config.seed, config.clientId, sub);
  const deploy = accountDeployer(
    new Account({
      provider,
      address: config.account.address,
      signer: config.account.privateKey,
    }),
    config.accountClass,
    config.loginChecker,
  );

  return serve(
    {
      "/salt": async (body) => {
        const { sub } = await readLetter(keys, config.clientId, letter(body));
        return { salt: num.toHex(salt(sub)) };
      },
      "/deploy": async (body) => {
        const { sub } = await readLetter(keys, config.clientId, letter(body));
        return {
          address: await deploy(identity(config.clientId, sub, salt(sub))),
        };
      },
      "/prove": async (body) => {
        const jwt = letter(body);
        const deviceKey = number(body, "device_key", FELT);
        const expiry = number(body, "expiry", U64);
        const randomness = number(body, "randomness", FELT);
        const { sub, key } = await readLetter(keys, config.clientId, jwt);
        let calldata;
        try {
          calldata = await checkCalldata({
            jwt,
            modulus: rsaModulus(await exportJWK(key)),
            salt: salt(sub),
            deviceKey,
            expiry,
            randomness,
          });
        } catch (e) {
          // The letter does not name this device key, or the login checker cannot read it
          throw new Refusal(403, e instanceof Error ? e.message : String(e));
        }
        return prove(provider, config.proverUrl, config.account, {
          contractAddress: config.loginChecker,
          entrypoint: "check",
          calldata,
        });
      },
    },
    port,
  );
}
