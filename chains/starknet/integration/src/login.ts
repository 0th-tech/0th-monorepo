// The login flow on the network the root Makefile sets, against the login checker make deploy
// wrote down, with a real Google login:
// 1. the person running the test logs in with Google; the letter's nonce names a new device key
// 2. the dapp's server gives the user's salt; the admin deploys and funds the account at the
//    login's identity
// 3. the dapp's server proves LoginChecker.check(letter, ...) in a virtual block
// 4. the account's first transaction carries the proof, registers the device key and sends STRK
// 5. a second transaction is signed by the device key alone
// 6. a proof of the same letter for another identity is refused in validation, at no cost
// 7. the letter changed to name another Google user cannot be proved: the login checker refuses it
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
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
import {
  checkCalldata,
  claims,
  googleKeys,
  identity,
  loginNonce,
  serializeByteArray,
} from "@0th/protocol";
import { type Proof, prove, startServer, waitForProver } from "@0th/server";
import { googleLetter, keyId } from "./google.ts";

const RPC_URL = required("RPC_URL");
const PROVER_URL = required("PROVER_URL");
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const LOGIN_CHECKER = required("LOGIN_CHECKER_ADDRESS");
const ACCOUNT_CLASS = required("ACCOUNT_CLASS_HASH");
const NO_EXPIRY = 0n;
const GOOGLE_CLIENT_ID = required("GOOGLE_CLIENT_ID");
const LOGIN_PORT = Number(process.env.LOGIN_PORT ?? 5173);
// A login transaction costs ~1.3 STRK; the gateway also needs its fee bounds, ~3x that, in the balance
const FUNDING = 5n * 10n ** 18n;
const PAYMENT = 10n ** 16n;
// What the account stores for a key that never expires
const REGISTERED_NO_EXPIRY = 2n ** 64n - 1n;
// Cairo may print a panic reason as text or as its hex felt
const panicked = (reason: string) =>
  new RegExp(`${reason}|0x${Buffer.from(reason).toString("hex")}`);
const LOGIN_NOT_PROVED = panicked("login not proved");
const INVALID_SEAL = panicked("invalid seal");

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
  if (!value) {
    throw new Error(`${name} is not set: run make integration from the root`);
  }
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

/** The letter without its seal, naming another Google user: what a forger would send */
function withSub(jwt: string, sub: string): string {
  const [header, payload] = jwt.split(".") as [string, string];
  const fields = JSON.parse(Buffer.from(payload, "base64url").toString());
  const forged = Buffer.from(JSON.stringify({ ...fields, sub }));
  return `${header}.${forged.toString("base64url")}`;
}

async function main(): Promise<boolean> {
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

  console.log("2. salt from the dapp's server, deploy and fund the account");
  const server = await dappServer(LOGIN_CHECKER);
  const { salt } = await post<{ salt: string }>(server, "/salt", { jwt });
  const id = identity(aud, sub, BigInt(salt));
  // Anyone may deploy it; its address follows from the identity alone (salt = identity)
  const address = await deploy(ACCOUNT_CLASS, [id, LOGIN_CHECKER], id);
  await provider.waitForTransaction(
    (await admin.execute([transfer(address, FUNDING)])).transaction_hash,
  );
  console.log(`  account ${address}\n  identity ${id}`);

  console.log("3. prove the login on the dapp's server");
  await waitForProver(PROVER_URL);
  const proof = await proveLogin(server, login);
  server.close();

  console.log("4. first transaction: proof + device key signature");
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

  console.log("5. second transaction: device key signature only");
  const device = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret),
  });
  const ok2 = await succeeded((await device.execute(payment)).transaction_hash);

  console.log("6. tampered: the same letter proved for another identity");
  // A server with another seed gives the user another salt, so another identity
  const other = await dappServer(LOGIN_CHECKER);
  const forged = await proveLogin(other, login);
  other.close();
  const attacker = new Account({
    provider,
    address,
    signer: new DeviceSigner(deviceSecret, expiry),
  });
  // The gateway checks the fee bounds against the balance before validation, so the account must
  // hold them for validation to decide
  const { l1_gas, l2_gas, l1_data_gas } = fee.resourceBounds;
  const maxFee = [l1_gas, l2_gas, l1_data_gas].reduce(
    (sum, { max_amount, max_price_per_unit }) =>
      sum + max_amount * max_price_per_unit,
    0n,
  );
  const shortfall = maxFee - (await balance(address));
  if (shortfall > 0n) {
    await provider.waitForTransaction(
      (await admin.execute([transfer(address, shortfall)])).transaction_hash,
    );
  }
  const before = await balance(address);
  let refused = false;
  try {
    // Fixed bounds skip the fee estimate; tip 0, as the top-up above leaves no room for one
    const tx = await attacker.execute(payment, {
      ...forged,
      resourceBounds: fee.resourceBounds,
      tip: 0n,
    });
    console.log(`  ACCEPTED: ${tx.transaction_hash}`);
    // Read the balance once it ran, so a fee it paid shows
    await provider.waitForTransaction(tx.transaction_hash);
  } catch (e) {
    if (!(e instanceof RpcError) || !e.isType("VALIDATION_FAILURE")) throw e;
    const reason = String(e.baseError.data);
    refused = LOGIN_NOT_PROVED.test(reason);
    console.log(
      `  refused in validation: ${refused ? "login not proved" : reason}`,
    );
  }
  const unchanged = (await balance(address)) === before;
  console.log(`  account balance unchanged: ${unchanged}`);

  console.log("7. tampered: the letter changed to name another Google user");
  // Sent straight to the prover, so only the login checker can refuse it, not the dapp's server.
  // The calldata keeps the real letter's seal and hint
  const real = await checkCalldata({
    jwt,
    modulus: keys.get(keyId(jwt))!,
    salt: BigInt(salt),
    deviceKey,
    expiry: NO_EXPIRY,
    randomness,
  });
  const signed = jwt.slice(0, jwt.lastIndexOf("."));
  const tampered = [
    ...serializeByteArray(withSub(signed, `${sub}0`)),
    ...real.slice(serializeByteArray(signed).length),
  ];
  let sealRefused = false;
  try {
    await prove(
      provider,
      PROVER_URL,
      { address: admin.address, privateKey: ADMIN_KEY },
      {
        contractAddress: LOGIN_CHECKER,
        entrypoint: "check",
        calldata: tampered,
      },
    );
    console.log("  PROVED");
  } catch (e) {
    sealRefused = INVALID_SEAL.test(String(e));
    console.log(`  not proved: ${sealRefused ? "invalid seal" : e}`);
  }

  return ok1 && registered && ok2 && refused && unchanged && sealRefused;
}

const passed = await main();
console.log(passed ? "PASS" : "FAIL");
if (!passed) process.exitCode = 1;
