import {
  type AccountConfig,
  clearSession,
  fetchProof,
  fetchSalt,
  finishLogin,
  getAccount,
  identity,
  isKeyRegistered,
  loadSession,
  registerSession,
  saveSession,
  ServerError,
  type Session,
  startLogin,
  StarkSigner,
  userIdOf,
  waitForSuccess,
} from "@0th/sdk";
import {
  type Account,
  cairo,
  type Call,
  CallData,
  RpcError,
  RpcProvider,
  validateAndParseAddress,
} from "starknet";
import { config } from "./config.ts";

const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const ONE_STRK = 10n ** 18n;
// The first send creates the account, and starknet.js holds back more than it spends
const FIRST_SEND_BALANCE = 4n * ONE_STRK;
const SERVER = "/api";
const NETWORK_KEY = "0th.demo.network";

const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
const accountConfig: AccountConfig = {
  classHash: config.classHash,
  loginChecker: config.loginChecker,
};

export type Login = {
  session: Session & { identity: string };
  account: Account;
};

export type Status = { strk: number; registered: boolean; canSend: boolean };

class LoginExpired extends Error {}

export const logIn = () => startLogin(config);
export const forgetLogin = clearSession;

export async function restoreLogin(): Promise<Login | undefined> {
  // Each network has its own salt seed, so a session from another one shows a wrong address
  if (localStorage.getItem(NETWORK_KEY) !== config.network) clearSession();
  localStorage.setItem(NETWORK_KEY, config.network);

  const saved = finishLogin() ?? loadSession();
  if (saved === undefined) return undefined;
  checkExpiry(saved);

  const session = {
    ...saved,
    identity: saved.identity ?? (await fetchIdentity(saved.token)),
  };
  saveSession(session);
  const signer = new StarkSigner(session.privateKey);
  const account = getAccount(
    provider,
    accountConfig,
    session.identity,
    signer,
  );
  const login = { session, account };

  // Devnet has no faucet page, but it can create STRK
  if (config.network === "devnet") {
    const { canSend } = await readStatus(login, false);
    if (!canSend) await mint(account.address);
  }
  return login;
}

// The salt is the server's, but the page computes the address itself from its own token
async function fetchIdentity(token: string | undefined): Promise<string> {
  if (token === undefined) throw new LoginExpired();
  return identity({
    issuer: config.issuer,
    clientId: config.clientId,
    userId: userIdOf(token),
    salt: await fetchSalt(SERVER, token),
  });
}

// A fee estimate cannot see an expired key, so the user would pay for a transaction that fails
function checkExpiry({ request }: Session) {
  if (Number(request.validUntil) <= Date.now() / 1000) throw new LoginExpired();
}

export async function readStatus(
  { session, account }: Login,
  wasRegistered: boolean,
): Promise<Status> {
  const [[low], registered] = await Promise.all([
    provider.callContract({
      contractAddress: STRK,
      entrypoint: "balance_of",
      calldata: [account.address],
    }),
    // A registered key stays registered, so it is asked only once
    wasRegistered ||
      isKeyRegistered(provider, account.address, session.request.keyHash),
  ]);
  const balance = BigInt(low!);
  return {
    strk: Number(balance / 10n ** 14n) / 10_000,
    registered,
    canSend: registered || balance >= FIRST_SEND_BALANCE,
  };
}

// Once the key is registered, the provider's token is no longer needed
export function forgetToken({ session }: Login) {
  saveSession({ ...session, token: undefined });
}

async function mint(address: string) {
  const response = await provider.channel.fetch("devnet_mint", {
    address,
    amount: 5 * Number(ONE_STRK),
    unit: "FRI",
  });
  const { result, error } = await response.json();
  if (error) throw new Error(JSON.stringify(error));
  await waitForSuccess(provider, result.tx_hash);
}

// Without a recipient, the user sends to their own account, so a test never loses money
export async function send(
  { session, account }: Login,
  recipient: string,
  registered: boolean,
  say: (text: string) => void,
): Promise<string> {
  checkExpiry(session);
  const { token, request, identity } = session;
  const transfer: Call = {
    contractAddress: STRK,
    entrypoint: "transfer",
    calldata: CallData.compile({
      recipient: validateAndParseAddress(recipient.trim() || account.address),
      amount: cairo.uint256(ONE_STRK / 100n),
    }),
  };

  if (registered) {
    say("Sending.");
    const { transaction_hash } = await account.execute(transfer);
    await waitForSuccess(provider, transaction_hash);
    return transaction_hash;
  }

  if (token === undefined) throw new LoginExpired();
  say("Asking the server for a proof. It takes about 30 seconds.");
  const proved = await fetchProof(SERVER, { token, ...request });
  say("Creating the account and sending. It takes about a minute.");
  try {
    return await registerSession({
      account,
      config: accountConfig,
      identity,
      ...request,
      proved,
      calls: [transfer],
    });
  } catch (error) {
    const registeredNow = await isKeyRegistered(
      provider,
      account.address,
      request.keyHash,
    ).catch(() => false);
    if (!registeredNow) throw error;
    throw new Error(
      `The key is registered, but the transfer failed. Send again, no new proof is needed. ${describe(error)}`,
    );
  }
}

export function needsLogin(error: unknown): boolean {
  return (
    error instanceof LoginExpired ||
    (error instanceof ServerError && error.status === 401)
  );
}

export function describe(error: unknown): string {
  if (needsLogin(error)) {
    return "The login has expired or was refused. Log in again.";
  }
  if (error instanceof ServerError && error.status === 503) {
    return "The prover is busy. Try again in a minute.";
  }
  // An RpcError's own message holds the whole request, proof included
  const text =
    error instanceof RpcError
      ? JSON.stringify(error.baseError)
      : error instanceof Error
        ? error.message
        : String(error);
  return text.slice(0, 500);
}
