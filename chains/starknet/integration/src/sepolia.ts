// The login flow on Sepolia, with a real Google login:
// 1. the admin deploys a key registry holding Google's current keys and a login checker
// 2. the person running the test logs in with Google; the letter's nonce names a new device key
// 3. the admin deploys and funds the account at the login's identity
// 4. the prover proves LoginChecker.check(letter, ...) in a virtual block
// 5. the account's first transaction carries the proof, registers the device key and sends STRK
// 6. a second transaction is signed by the device key alone
// 7. a proof of the same letter for another identity is refused in validation, at no cost
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  Account,
  EDAMode,
  RpcError,
  RpcProvider,
  Signer,
  constants,
  ec,
  hash,
  num,
  stark,
  transaction,
  type Call,
  type ResourceBoundsBN,
  type Signature,
  type V3TransactionDetails,
} from "starknet";
import {
  checkCalldata,
  claims,
  identity,
  keyHash,
  loginNonce,
} from "@0th/protocol";
import { googleKeys, googleLetter, keyId } from "./google.ts";

const RPC_URL =
  process.env.STARKNET_RPC_URL ??
  "https://sepolia.nodes.starknet.org/rpc/v0_10";
const PROVER_URL = process.env.PROVER_URL ?? "http://127.0.0.1:3000";
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const CLASSES = resolve(import.meta.dirname, "../../contracts/target/release");
// The gateway refuses proof facts whose base block is less than 10 blocks old
const PROOF_BLOCK_AGE = 10;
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
type Proof = Required<Pick<V3TransactionDetails, "proof" | "proofFacts">>;

/** The prover's answer to starknet_proveTransaction */
type ProveResult = { proof: string; proof_facts: string[] };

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

async function waitForProver(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await rpc<string>(PROVER_URL, "starknet_specVersion", []);
      return;
    } catch {
      await sleep(2000);
    }
  }
  throw new Error(`no prover at ${PROVER_URL} (make prover)`);
}

async function rpc<T>(
  url: string,
  method: string,
  params: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (body.result === undefined) {
    throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  }
  return body.result;
}

/**
 * Proves call as the admin's transaction in a virtual block on the latest block. The transaction
 * is never sent: a virtual block pays no fee, so every price is 0
 */
async function prove(call: Call): Promise<Proof> {
  // One block behind the tip: the public RPC's nodes lag each other, so a block one node just
  // reported may be unknown to the next
  const block = (await provider.getBlockNumber()) - 1;
  const nonce = await provider.getNonceForAddress(admin.address, block);
  const calldata = transaction.getExecuteCalldata([call], "1").map(num.toHex);
  const resourceBounds: ResourceBoundsBN = {
    l1_gas: { max_amount: 0n, max_price_per_unit: 0n },
    // A full letter check runs ~146M L2 gas in snforge
    l2_gas: { max_amount: 0x20000000n, max_price_per_unit: 0n },
    l1_data_gas: { max_amount: 0x1b0n, max_price_per_unit: 0n },
  };
  const txHash = hash.calculateInvokeTransactionHash({
    senderAddress: admin.address,
    version: "0x3",
    compiledCalldata: calldata,
    chainId: constants.StarknetChainId.SN_SEPOLIA,
    nonce,
    accountDeploymentData: [],
    nonceDataAvailabilityMode: EDAMode.L1,
    feeDataAvailabilityMode: EDAMode.L1,
    resourceBounds,
    tip: 0,
    paymasterData: [],
  });
  const { r, s } = ec.starkCurve.sign(txHash, ADMIN_KEY);
  const started = Date.now();
  const result = await rpc<ProveResult>(
    PROVER_URL,
    "starknet_proveTransaction",
    {
      block_id: { block_number: block },
      transaction: {
        type: "INVOKE",
        version: "0x3",
        sender_address: admin.address,
        calldata,
        nonce: num.toHex(nonce),
        resource_bounds: stark.resourceBoundsToHexString(resourceBounds),
        tip: "0x0",
        paymaster_data: [],
        account_deployment_data: [],
        nonce_data_availability_mode: "L1",
        fee_data_availability_mode: "L1",
        signature: [num.toHex(r), num.toHex(s)],
      },
    },
  );
  console.log(
    `  proved at block ${block} in ${(Date.now() - started) / 1000} s`,
  );
  await provider.waitForBlock(block + PROOF_BLOCK_AGE, 3000);
  return { proof: result.proof, proofFacts: result.proof_facts };
}

function check(loginChecker: string, calldata: string[]): Call {
  return { contractAddress: loginChecker, entrypoint: "check", calldata };
}

async function main(): Promise<boolean> {
  await waitForProver();

  console.log("1. key registry with Google's keys, login checker");
  // A fresh registry and checker per run; the real ones are deployed once
  const registry = await deploy(
    await declare("registry_Registry"),
    [admin.address],
    stark.randomAddress(),
  );
  const keys = await googleKeys();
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

  console.log("2. Google login");
  const deviceSecret = stark.randomAddress();
  const deviceKey = BigInt(ec.starkCurve.getStarkKey(deviceSecret));
  const randomness = BigInt(stark.randomAddress());
  const jwt = await googleLetter(
    GOOGLE_CLIENT_ID,
    loginNonce(deviceKey, NO_EXPIRY, randomness),
    LOGIN_PORT,
  );
  const modulus = keys.get(keyId(jwt));
  if (modulus === undefined)
    throw new Error("the letter's key is not Google's");
  const { aud, sub } = claims(jwt);
  // MOCK: a random salt per run, so each run gets a fresh account. The dapp's server derives the
  // real salt from a seed
  const salt = BigInt(stark.randomAddress());
  const login = { jwt, modulus, deviceKey, expiry: NO_EXPIRY, randomness };

  console.log("3. deploy and fund the account");
  const id = identity(aud, sub, salt);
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

  console.log("4. prove the login");
  const proof = await prove(
    check(loginChecker, await checkCalldata({ ...login, salt })),
  );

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
  const forged = await prove(
    check(
      loginChecker,
      await checkCalldata({ ...login, salt: BigInt(stark.randomAddress()) }),
    ),
  );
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
