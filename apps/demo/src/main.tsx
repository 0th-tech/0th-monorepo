import { render } from "@solidjs/web";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { config } from "./config.ts";
import * as wallet from "./wallet.ts";

const REFRESH_MS = 5000;

function App() {
  const [login, setLogin] = createSignal<wallet.Login>();
  const [status, setStatus] = createSignal<wallet.Status>();
  const [recipient, setRecipient] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [transaction, setTransaction] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  function logOut() {
    wallet.forgetLogin();
    setLogin(undefined);
  }

  function fail(error: unknown) {
    if (wallet.needsLogin(error)) logOut();
    setMessage(wallet.describe(error));
  }

  async function refresh(current: wallet.Login) {
    const wasRegistered = status()?.registered ?? false;
    const next = await wallet.readStatus(current, wasRegistered);
    // The user may have logged out during the read
    if (login() !== current) return;
    if (next.registered && !wasRegistered) wallet.forgetToken(current);
    setStatus(next);
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    await task().catch(fail);
    const current = login();
    if (current) await refresh(current).catch(() => {});
    setBusy(false);
  }

  const send = (current: wallet.Login, registered: boolean) =>
    run(async () => {
      setTransaction("");
      setTransaction(
        await wallet.send(current, recipient(), registered, setMessage),
      );
      setMessage("Sent.");
    });

  onSettled(() => {
    void run(async () => {
      const restored = await wallet.restoreLogin();
      setLogin(restored);
      if (restored) await refresh(restored);
    });
  });

  createEffect(login, (current) => {
    if (!current) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh(current).catch(() => {});
    }, REFRESH_MS);
    return () => clearInterval(timer);
  });

  return (
    <>
      <h1>0th demo on {config.network}</h1>
      <Show
        when={login()}
        fallback={
          <button disabled={busy()} onClick={() => run(wallet.logIn)}>
            Log in with Google
          </button>
        }
      >
        {(current) => (
          <>
            <p>Your account: {current().account.address}</p>
            <p>Balance: {status()?.strk} STRK</p>
            <Show when={status()?.canSend === false && config.faucetUrl}>
              <a href={config.faucetUrl} target="_blank">
                Fund my account (at least 4 STRK)
              </a>
            </Show>
            <input
              placeholder="Recipient (empty: your own account)"
              value={recipient()}
              onInput={(event) => setRecipient(event.currentTarget.value)}
            />
            <button
              disabled={busy() || !status()?.canSend}
              onClick={() => send(current(), status()!.registered)}
            >
              Send 0.01 STRK
            </button>
            <button onClick={logOut}>Log out</button>
          </>
        )}
      </Show>
      <p role="status">{message()}</p>
      <Show when={transaction()}>
        <a
          href={config.explorerUrl && config.explorerUrl + transaction()}
          target="_blank"
        >
          {transaction()}
        </a>
      </Show>
    </>
  );
}

render(() => <App />, document.body);
