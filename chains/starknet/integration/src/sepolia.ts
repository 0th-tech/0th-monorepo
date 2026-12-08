// The login flow on Sepolia, with a real Google login:
// 1. the person running the test logs in with Google; the letter's nonce names a new device key
// 2. the admin deploys a key registry holding Google's current keys and a login checker
// 3. the dapp's server gives the user's salt; the admin deploys and funds the account at the
//    login's identity
// 4. the dapp's server proves LoginChecker.check(letter, ...) in a virtual block
// 5. the account's first transaction carries the proof, registers the device key and sends STRK
// 6. a second transaction is signed by the device key alone
// 7. a proof of the same letter for another identity is refused in validation, at no cost
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import {
  Account,
  RpcError,
  RpcProvider,
  Signer,
  ec,
  num,
  stark,
  type Call,
  type Signature,
  type V3TransactionDetails,
} from "starknet";
import { claims, identity, keyHash, loginNonce } from "@0th/protocol";
import { type Proof, startServer, waitForProver } from "@0th/server";
import { googleKeys, googleLetter, keyId } from "./google.ts";

const RPC_URL =
  process.env.STARKNET_RPC_URL ??
  "https://sepolia.nodes.starknet.org/rpc/v0_10";
const PROVER_URL = process.env.PROVER_URL ?? "http://127.0.0.1:3000";
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const CLASSES = resolve(import.meta.dirname, "../../contracts/target/release");
const NO_EXPIRY = 0n;
const GOOGLE_CLIENT_ID = required("GOOGLE_CLIENT_ID");
const LOGIN_PORT = Number(process.env.LOGIN_PORT ?? 5173);
// A login transaction costs ~1.2 STRK. The tampered run reuses its fee bounds, which the gateway
// checks against the balance before validation, so the account keeps enough for them
const FUNDING = 5n * 10n ** 18n;
const PAYMENT = 10n ** 16n;
// What the account stores for a key that never expires
const REGISTERED_NO_EXPIRY = 2n ** 64n - 1n;
const LOGIN_NOT_PROVED = new RegExp(
  `login not proved|0x${Buffer.from("login not proved").toString("hex")}`,
);

/** What a transaction needs to carry a proof */
type ProofDetails = Required<
  Pick<V3TransactionDetails, "proof" | "proofFacts">
>;

const provider = new RpcProvider({ nodeUrl: RPC_URL });
const ADMIN_KEY = required("ADMIN_PRIVATE_KEY");
const admin = new Account({
  provider,
  address: required("ADMIN_ADDRESS"),
  signer: ADMIN_KEY,
});

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

/** Signs as the account expects: [device_key, r, s], then extra (the login's expiry) */
class DeviceSigner extends Signer {
  readonly extra: readonly string[];

  constructor(privateKey: string, extra: readonly string[] = []) {
    super(privateKey);
    this.extra = extra;
  }

  protected override async signRaw(msgHash: string): Promise<Signature> {
    const { r, s } = ec.starkCurve.sign(msgHash, this.pk);
    return [
      ec.starkCurve.getStarkKey(this.pk),
      num.toHex(r),
      num.toHex(s),
      ...this.extra,
    ];
  }
}

async function declare(name: string): Promise<string> {
  const base = `${CLASSES}/${name}`;
  const { class_hash, transaction_hash } = await admin.declareIfNot({
    contract: JSON.parse(readFileSync(`${base}.contract_class.json`, "utf8")),
    casm: JSON.parse(
      readFileSync(`${base}.compiled_contract_class.json`, "utf8"),
    ),
  });
  if (transaction_hash) await provider.waitForTransaction(transaction_hash);
  return class_hash;
}

/** Not unique: the address depends on the salt, class and calldata, not on the deployer */
async function deploy(
  classHash: string,
  constructorCalldata: string[],
  salt: string,
): Promise<string> {
  const { contract_address, transaction_hash } = await admin.deployContract({
    classHash,
    constructorCalldata,
    salt,
    unique: false,
  });
  await provider.waitForTransaction(transaction_hash);
  return contract_address;
}

async function succeeded(transactionHash: string): Promise<boolean> {
  const ok = (await provider.waitForTransaction(transactionHash)).isSuccess();
  console.log(`  ${transactionHash} ${ok ? "SUCCEEDED" : "FAILED"}`);
  return ok;
}

function transfer(to: string, amount: bigint): Call {
  return {
    contractAddress: STRK,
    entrypoint: "transfer",
    calldata: [to, num.toHex(amount), "0x0"],
  };
}

async function balance(address: string): Promise<bigint> {
  const [low] = await provider.callContract({
    contractAddress: STRK,
    entrypoint: "balance_of",
    calldata: [address],
  });
  return BigInt(low!);
}

/**
 * Runs the dapp's server for this login checker. MOCK: a fresh salt seed per server, where a dapp
 * keeps one seed for good. The admin's account signs the transaction the prover runs
 */
function dappServer(loginChecker: string): Promise<Server> {
  return startServer(
    {
      seed: randomBytes(32),
      clientId: GOOGLE_CLIENT_ID,
      loginChecker,
      rpcUrl: RPC_URL,
      proverUrl: PROVER_URL,
      provingAccount: { address: admin.address, privateKey: ADMIN_KEY },
    },
    0,
  );
}

/** Calls the dapp's server as the dapp's page does */
async function post<T>(
  server: Server,
  route: string,
  body: object,
): Promise<T> {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${route}: ${res.status} ${answer.error}`);
  return answer;
}

async function proveLogin(
  server: Server,
  login: { jwt: string; deviceKey: bigint; expiry: bigint; randomness: bigint },
): Promise<ProofDetails> {
  const { proof, proof_facts } = await post<Proof>(server, "/prove", {
    jwt: login.jwt,
    device_key: num.toHex(login.deviceKey),
    expiry: num.toHex(login.expiry),
    randomness: num.toHex(login.randomness),
  });
  return { proof, proofFacts: proof_facts };
}

async function main(): Promise<boolean> {
  await waitForProver(PROVER_URL);

  console.log("1. Google login");
  const keys = await googleKeys();
  const deviceSecret = stark.randomAddress();
  const deviceKey = BigInt(ec.starkCurve.getStarkKey(deviceSecret));
  const randomness = BigInt(stark.randomAddress());
  const jwt = await googleLetter(
    GOOGLE_CLIENT_ID,
    loginNonce(deviceKey, NO_EXPIRY, randomness),
    LOGIN_PORT,
  );
  if (!keys.has(keyId(jwt)))
    throw new Error("the letter's key is not Google's");
  const { aud, sub } = claims(jwt);
  const login = { jwt, deviceKey, expiry: NO_EXPIRY, randomness };

  console.log("2. key registry with Google's keys, login checker");
  // A fresh registry and checker per run; the real ones are deployed once
  const registry = await deploy(
    await declare("registry_Registry"),
    [admin.address],
    stark.randomAddress(),
  );
  await provider.waitForTransaction(
    (
      await admin.execute(
        [...keys.values()].map((modulus) => ({
          contractAddress: registry,
          entrypoint: "renew_key",
          calldata: [keyHash(modulus)],
        })),
      )
    ).transaction_hash,
  );
  const loginChecker = await deploy(
    await declare("login_checker_LoginChecker"),
    [registry],
    stark.randomAddress(),
  );
  console.log(`  registry ${registry}\n  login checker ${loginChecker}`);

  console.log("3. salt from the dapp's server, deploy and fund the account");
  const server = await dappServer(loginChecker);
  const { salt } = await post<{ salt: string }>(server, "/salt", { jwt });
  const id = identity(aud, sub, BigInt(salt));
  // Anyone may deploy it; its address follows from the identity alone (salt = identity)
  const address = await deploy(
    await declare("account_Account"),
    [id, loginChecker],
    id,
  );
  await provider.waitForTransaction(
    (await admin.execute([transfer(address, FUNDING)])).transaction_hash,
  );
  console.log(`  account ${address}\n  identity ${id}`);

  console.log("4. prove the login on the dapp's server");
  const proof = await proveLogin(server, login);
  server.close();

  console.log("5. first transaction: proof + device key signature");
  const expiry = [num.toHex(NO_EXPIRY)];
  const first = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret, expiry),
  });
  const payment = [transfer(admin.address, PAYMENT)];
  const fee = await first.estimateInvokeFee(payment, proof);
  const tx1 = await first.execute(payment, {
    ...proof,
    resourceBounds: fee.resourceBounds,
  });
  const ok1 = await succeeded(tx1.transaction_hash);
  const [stored] = await provider.callContract({
    contractAddress: address,
    entrypoint: "get_device_key_expiry",
    calldata: [num.toHex(deviceKey)],
  });
  const registered = BigInt(stored!) === REGISTERED_NO_EXPIRY;
  console.log(`  device key registered, no expiry: ${registered}`);

  console.log("6. second transaction: device key signature only");
  const device = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret),
  });
  const ok2 = await succeeded((await device.execute(payment)).transaction_hash);

  console.log("7. tampered: the same letter proved for another identity");
  // A server with another seed gives the user another salt, so another identity
  const other = await dappServer(loginChecker);
  const forged = await proveLogin(other, login);
  other.close();
  const attacker = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret, expiry),
  });
  const before = await balance(address);
  let refused = false;
  try {
    // Fixed bounds, so the gateway's validation decides, not the fee estimate
    const tx = await attacker.execute(payment, {
      ...forged,
      resourceBounds: fee.resourceBounds,
    });
    console.log(`  ACCEPTED: ${tx.transaction_hash}`);
    // Read the balance once it ran, so a fee it paid shows
    await provider.waitForTransaction(tx.transaction_hash);
  } catch (e) {
    if (!(e instanceof RpcError) || !e.isType("VALIDATION_FAILURE")) throw e;
    // Cairo may print the panic reason as text or as its hex felt
    const reason = String(e.baseError.data);
    refused = LOGIN_NOT_PROVED.test(reason);
    console.log(
      `  refused in validation: ${refused ? "login not proved" : reason}`,
    );
  }
  const unchanged = (await balance(address)) === before;
  console.log(`  account balance unchanged: ${unchanged}`);

  return ok1 && registered && ok2 && refused && unchanged;
}

const passed = await main();
console.log(passed ? "PASS" : "FAIL");
if (!passed) process.exitCode = 1;
