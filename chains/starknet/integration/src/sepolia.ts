// The login flow on Sepolia, with the stub login checker:
// 1. the admin declares and deploys the contracts and funds a fresh account
// 2. the prover proves LoginChecker.check(identity, device key, expiry) in a virtual block
// 3. the account's first transaction carries the proof, registers the device key and sends STRK
// 4. a second transaction is signed by the device key alone
// 5. a proof for another identity is refused in validation, and the account pays nothing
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

const RPC_URL =
  process.env.STARKNET_RPC_URL ??
  "https://sepolia.nodes.starknet.org/rpc/v0_10";
const PROVER_URL = process.env.PROVER_URL ?? "http://127.0.0.1:3000";
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const CLASSES = resolve(import.meta.dirname, "../../contracts/target/release");
// The gateway refuses proof facts whose base block is less than 10 blocks old
const PROOF_BLOCK_AGE = 10;
const NO_EXPIRY = "0x0";
// A login transaction costs ~1.2 STRK
// The tampered run reuses its fee bounds, and the gateway checks them against the balance
// before validation, so the account keeps enough for them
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
 * Proves call as the admin's transaction in a virtual block on top of the latest block
 * The transaction is never sent: a virtual block pays no fee, so every price is 0
 */
async function prove(call: Call): Promise<Proof> {
  // One block behind the tip: the public RPC's nodes can lag each other,
  // and a block one node just reported may still be unknown to the next
  const block = (await provider.getBlockNumber()) - 1;
  const nonce = await provider.getNonceForAddress(admin.address, block);
  const calldata = transaction.getExecuteCalldata([call], "1").map(num.toHex);
  const resourceBounds: ResourceBoundsBN = {
    l1_gas: { max_amount: 0n, max_price_per_unit: 0n },
    l2_gas: { max_amount: 0x7000000n, max_price_per_unit: 0n },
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

function check(
  loginChecker: string,
  identity: string,
  deviceKey: string,
): Call {
  return {
    contractAddress: loginChecker,
    entrypoint: "check",
    calldata: [identity, deviceKey, NO_EXPIRY],
  };
}

async function main(): Promise<boolean> {
  await waitForProver();

  console.log("1. declare, deploy, fund");
  // MOCK: a fresh checker per run, at a random salt
  // The real checker is deployed once
  const loginChecker = await deploy(
    await declare("login_checker_LoginChecker"),
    [],
    stark.randomAddress(),
  );
  // MOCK: a random identity per run, so each run gets a fresh account
  // The real identity is a hash of the Google letter's claims and the salt
  const identity = stark.randomAddress();
  // Anyone may deploy it; its address follows from the identity alone (salt = identity)
  const address = await deploy(
    await declare("account_Account"),
    [identity, loginChecker],
    identity,
  );
  await provider.waitForTransaction(
    (await admin.execute([transfer(address, FUNDING)])).transaction_hash,
  );
  console.log(
    `  login checker ${loginChecker}\n  account ${address}\n  identity ${identity}`,
  );

  console.log("2. prove the login");
  const deviceSecret = stark.randomAddress();
  const deviceKey = ec.starkCurve.getStarkKey(deviceSecret);
  const login = await prove(check(loginChecker, identity, deviceKey));

  console.log("3. first transaction: proof + device key signature");
  const first = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret, [NO_EXPIRY]),
  });
  const payment = [transfer(admin.address, PAYMENT)];
  const fee = await first.estimateInvokeFee(payment, login);
  const tx1 = await first.execute(payment, {
    ...login,
    resourceBounds: fee.resourceBounds,
  });
  const ok1 = await succeeded(tx1.transaction_hash);
  const [expiry] = await provider.callContract({
    contractAddress: address,
    entrypoint: "get_device_key_expiry",
    calldata: [deviceKey],
  });
  const registered = BigInt(expiry!) === REGISTERED_NO_EXPIRY;
  console.log(`  device key registered, no expiry: ${registered}`);

  console.log("4. second transaction: device key signature only");
  const device = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret),
  });
  const ok2 = await succeeded((await device.execute(payment)).transaction_hash);

  console.log("5. tampered: a proof for another identity");
  const otherSecret = stark.randomAddress();
  const otherKey = ec.starkCurve.getStarkKey(otherSecret);
  const forged = await prove(
    check(loginChecker, stark.randomAddress(), otherKey),
  );
  const attacker = new Account({
    provider,
    address,
    signer: new DeviceSigner(otherSecret, [NO_EXPIRY]),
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
