import {
  DeviceAccount,
  LoginExpired,
  type Session,
  clearSession,
  loadSession,
  loginProof,
  startLogin,
} from "@0th/starknet";
import { RpcProvider, num } from "starknet";

const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const AMOUNT = 10n ** 16n;

// vite.config.ts forwards /rpc to the network and /api to the dapp's server
const provider = new RpcProvider({ nodeUrl: `${location.origin}/rpc` });
const config = {
  clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
  // The Google client lists this page, with its trailing slash
  redirectUri: `${location.origin}/`,
  serverUrl: `${location.origin}/api`,
};

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const log = (line: string) => (element("log").textContent += `${line}\n`);
const fail = (e: unknown) => {
  log(`error: ${e instanceof Error ? e.message : e}`);
  console.error(e);
  if (e instanceof LoginExpired) show(undefined);
};
const since = (start: number) =>
  `${((performance.now() - start) / 1000).toFixed(1)} s`;

let account: DeviceAccount | undefined;

async function showBalance(address: string) {
  const [low] = await provider.callContract({
    contractAddress: STRK,
    entrypoint: "balance_of",
    calldata: [address],
  });
  element("balance").textContent = (Number(BigInt(low!)) / 1e18).toFixed(4);
}

function show(session: Session | undefined) {
  account = session && new DeviceAccount(provider, session, config.serverUrl);
  element("logged-out").hidden = !!session;
  element("logged-in").hidden = !session;
  if (!session) return;
  element("address").textContent = session.address;
  element<HTMLInputElement>("to").value ||= session.address;
  showBalance(session.address).catch(fail);
}

async function start() {
  const begin = performance.now();
  if (location.hash.includes("id_token"))
    log("logging in: the dapp's server deploys and funds the account");
  const session = await loadSession(config);
  show(session);
  if (!session?.login || session.login.proof) return;
  log("the dapp's server proves the login in the background");
  await loginProof(session, config.serverUrl);
  log(`login proved after ${since(begin)}`);
}

async function send() {
  if (!account) return;
  const button = element<HTMLButtonElement>("send");
  button.disabled = true;
  try {
    const begin = performance.now();
    const { transaction_hash } = await account.execute({
      contractAddress: STRK,
      entrypoint: "transfer",
      calldata: [
        element<HTMLInputElement>("to").value,
        num.toHex(AMOUNT),
        "0x0",
      ],
    });
    const receipt = await provider.waitForTransaction(transaction_hash);
    const status = receipt.isSuccess() ? "SUCCEEDED" : "FAILED";
    log(`sent 0.01 STRK: ${transaction_hash} ${status} in ${since(begin)}`);
    await showBalance(account.address);
  } catch (e) {
    fail(e);
  } finally {
    button.disabled = false;
  }
}

element("login").onclick = () => {
  const hours = element<HTMLInputElement>("hours").value;
  try {
    startLogin({ ...config, lifetimeHours: hours ? Number(hours) : undefined });
  } catch (e) {
    fail(e);
  }
};
element("send").onclick = send;
element("logout").onclick = () => {
  clearSession();
  show(undefined);
  log("logged out");
};
start().catch((e) => {
  fail(e);
  if (!account) show(undefined);
});
