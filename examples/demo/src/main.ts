import {
  type Session,
  accountAddress,
  clearSession,
  finishLogin,
  pendingLogin,
  resumeSession,
  sessionAccount,
  startLogin,
} from "@0th/starknet";
import { CallData, RpcProvider, cairo, uint256 } from "starknet";

// Vite inlines these at build time, so a missing one is undefined in the bundle
function need(name: string) {
  const value = import.meta.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const provider = new RpcProvider({ nodeUrl: need("VITE_RPC_URL") });
const deployment = {
  verifierClassHash: need("VITE_VERIFIER_CLASS_HASH"),
  registryAddress: need("VITE_REGISTRY_ADDRESS"),
  accountClassHash: need("VITE_ACCOUNT_CLASS_HASH"),
};
const config = {
  clientId: need("VITE_GOOGLE_CLIENT_ID"),
  // Google answers to this page, registered with its trailing slash
  redirectUri: `${location.origin}/`,
  serverUrl: need("VITE_SERVER_URL"),
};

const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

const log = document.getElementById("log")!;
const say = (line: string) => (log.textContent += line + "\n");
const fail = (e: unknown) => {
  say(`error: ${e}`);
  console.error(e);
};
const seconds = (since: number) =>
  `${((performance.now() - since) / 1000).toFixed(1)}s`;
const transferButton = document.getElementById("transfer") as HTMLButtonElement;
const signOutButton = document.getElementById("sign-out") as HTMLButtonElement;

let session: Session | undefined;
let address = "";

async function balance(address: string) {
  const [low, high] = await provider.callContract({
    contractAddress: STRK,
    entrypoint: "balance_of",
    calldata: [address],
  });
  return uint256.uint256ToBN({ low: low!, high: high! });
}

function show(next: Session | undefined) {
  session = next;
  address = next ? accountAddress(deployment, next.identity) : "";
  document.getElementById("account")!.textContent = next
    ? `account ${address}`
    : "";
  transferButton.disabled = signOutButton.disabled = !next;
}

async function start() {
  const pending = pendingLogin();
  if (!pending) {
    show(resumeSession());
    if (session) say("session resumed");
    return;
  }
  const since = performance.now();
  show(await finishLogin(pending, config));
  say(`logged in, session key proved in ${seconds(since)}`);
}

async function transfer() {
  if (!session) return;
  try {
    // The account pays for its own deploy and transactions
    if ((await balance(address)) === 0n) {
      say(`send STRK to ${address}, then transfer again`);
      return;
    }
    const since = performance.now();
    const { transaction_hash } = await sessionAccount(
      provider,
      deployment,
      session,
    ).execute({
      contractAddress: STRK,
      entrypoint: "transfer",
      calldata: CallData.compile([address, cairo.uint256(1)]),
    });
    await provider.waitForTransaction(transaction_hash, {
      retryInterval: 1000,
    });
    say(`transfer ${transaction_hash} accepted in ${seconds(since)}`);
  } catch (e) {
    fail(e);
  }
}

document.getElementById("login")!.onclick = () => startLogin(config);
transferButton.onclick = transfer;
signOutButton.onclick = () => {
  clearSession();
  show(undefined);
  say("signed out");
};
start().catch(fail);
