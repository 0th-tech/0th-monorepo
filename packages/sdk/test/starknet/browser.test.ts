import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  clearSession,
  finishLogin,
  loadSession,
  loginNonce,
  saveSession,
  startLogin,
  StarkSigner,
} from "../../src/index.ts";

const PROVIDER = {
  authUrl: "https://provider.test/auth",
  clientId: "dapp client",
};

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

// FAKE page: an address bar, a history that can rewrite it, and both storages
function fakePage() {
  const location = {
    origin: "http://localhost:5173",
    pathname: "/",
    search: "",
    hash: "",
    assign: vi.fn((url: string) => void url),
  };
  const history = {
    replaceState: vi.fn((_: null, __: string, url: string) => {
      location.hash = new URL(url, location.origin).hash;
    }),
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", history);
  vi.stubGlobal("localStorage", fakeStorage());
  vi.stubGlobal("sessionStorage", fakeStorage());
  return { location, history };
}

let page: ReturnType<typeof fakePage>;
beforeEach(() => void (page = fakePage()));
afterEach(() => void vi.unstubAllGlobals());

function redirectedTo() {
  return new URL(page.location.assign.mock.lastCall![0]);
}

test("the login asks the provider for a token whose nonce names the new session key", async () => {
  await startLogin(PROVIDER);

  const url = redirectedTo();
  expect(url.origin + url.pathname).toBe(PROVIDER.authUrl);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: PROVIDER.clientId,
    redirect_uri: "http://localhost:5173/",
    response_type: "id_token",
    scope: "openid",
  });
  // The page saved the key and randomness, so it can compute the same nonce after the redirect
  page.location.hash = `#id_token=a.b.c&state=${url.searchParams.get("state")}`;
  const session = finishLogin()!;
  expect(url.searchParams.get("nonce")).toBe(loginNonce(session.request));
  // The key that signs later must be the one the nonce names
  expect(session.request.keyHash).toBe(
    await new StarkSigner(session.privateKey).getKeyHash(),
  );
  expect(session.token).toBe("a.b.c");
});

test("coming back from the provider gives the token once, and clears the address bar", async () => {
  await startLogin(PROVIDER);
  const state = redirectedTo().searchParams.get("state");
  page.location.hash = `#state=${state}&id_token=a.b.c&authuser=0`;

  expect(finishLogin()?.token).toBe("a.b.c");
  expect(page.location.hash).toBe("");
  expect(finishLogin()).toBeUndefined();
});

test("a token that this page did not ask for is refused, and so is a refusal by the provider", async () => {
  expect(finishLogin()).toBeUndefined();

  // Someone sent the user a link with a token of their own
  page.location.hash = "#id_token=a.b.c&state=forged";
  expect(() => finishLogin()).toThrow("state");
  await startLogin(PROVIDER);
  page.location.hash = "#id_token=a.b.c&state=forged";
  expect(() => finishLogin()).toThrow("state");
  expect(loadSession()).toBeUndefined();

  await startLogin(PROVIDER);
  const state = redirectedTo().searchParams.get("state");
  page.location.hash = `#error=access_denied&state=${state}`;
  expect(() => finishLogin()).toThrow("access_denied");
});

test("a session survives a reload until it is cleared", () => {
  const session = {
    privateKey: "0x1",
    request: { keyHash: "0x2", validUntil: 3, randomness: "0x4" },
    token: "a.b.c",
  };

  saveSession(session);
  expect(loadSession()).toEqual(session);

  clearSession();
  expect(loadSession()).toBeUndefined();
});

test("a damaged saved session is dropped, so the page still starts", () => {
  localStorage.setItem("0th.session", "{");

  expect(loadSession()).toBeUndefined();
  expect(localStorage.getItem("0th.session")).toBeNull();
});
