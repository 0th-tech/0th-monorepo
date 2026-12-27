import { fetchProof, fetchSalt, loginNonce } from "@0th/sdk";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { inspect } from "node:util";
import { constants, RpcProvider } from "starknet";
import { expect, onTestFinished, test, vi } from "vitest";
import { createDappServer } from "../src/server.ts";

const ISSUER = "https://provider.test";
const CLIENT_ID = "dapp";
const REQUEST = { keyHash: "0x1", validUntil: 1, randomness: "0x2" };

const { publicKey, privateKey } = await generateKeyPair("RS256");
const otherKeys = await generateKeyPair("RS256");

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function logIn(claims: JWTPayload = {}, key = privateKey) {
  return new SignJWT({
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "123",
    nonce: loginNonce(REQUEST),
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test key" })
    .sign(key);
}

// Nothing listens there, so only a request that passes every check fails with 500
const DOWN = "http://127.0.0.1:1";

// FAKE node and prover in one, which fails every proof
function startFailingProver(
  error = { code: -32603, message: "the login reverted" },
): Promise<string> {
  return listen(
    createServer(async (request, response) => {
      const { id, method } = (await json(request)) as {
        id: number;
        method: string;
      };
      const replies: Record<string, object> = {
        starknet_chainId: { result: constants.StarknetChainId.SN_SEPOLIA },
        starknet_getNonce: { result: "0x0" },
        starknet_proveTransaction: { error },
      };
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...replies[method] }));
    }),
  );
}

async function startServer({ keysStatus = 200, nodeUrl = DOWN } = {}) {
  const keys = [{ ...(await exportJWK(publicKey)), kid: "test key" }];
  const keysUrl = await listen(
    createServer((_, response) => {
      response.writeHead(keysStatus).end(JSON.stringify({ keys }));
    }),
  );
  return listen(
    createDappServer({
      issuer: ISSUER,
      keysUrl,
      clientId: CLIENT_ID,
      saltSeed: Buffer.alloc(32, 1),
      loginChecker: "0x1",
      proverUrl: nodeUrl,
      provider: new RpcProvider({ nodeUrl }),
    }),
  );
}

test("a salt depends on the user only, not on the token", async () => {
  const server = await startServer();

  const salt = await fetchSalt(server, await logIn());

  expect(await fetchSalt(server, await logIn({ nonce: "0x1" }))).toBe(salt);
  expect(await fetchSalt(server, await logIn({ iss: "provider.test" }))).toBe(
    salt,
  );
  expect(await fetchSalt(server, await logIn({ sub: "124" }))).not.toBe(salt);
});

test("a token that is not a valid login to this dapp gets no salt and no proof", async () => {
  const server = await startServer();
  const refused = [
    "not a token",
    await logIn({}, otherKeys.privateKey),
    await logIn({ iss: "https://other.test" }),
    await logIn({ aud: "other dapp" }),
    await logIn({ exp: Math.floor(Date.now() / 1000) - 1 }),
    await logIn({ exp: undefined }),
    await logIn({ sub: undefined }),
  ];

  for (const token of refused) {
    await expect(fetchSalt(server, token)).rejects.toThrow("401");
    await expect(fetchProof(server, { token, ...REQUEST })).rejects.toThrow(
      "401",
    );
  }
});

test("a proof is refused when the token names another key, expiry or randomness", async () => {
  const server = await startServer();
  const token = await logIn();

  for (const other of [
    { keyHash: "0x3" },
    { validUntil: 2 },
    { randomness: "0x4" },
  ]) {
    await expect(
      fetchProof(server, { token, ...REQUEST, ...other }),
    ).rejects.toMatchObject({ status: 400 });
  }
});

test("a busy prover gives 503, so the page can ask the user to try later", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const busy = await startFailingProver({ code: -32005, message: "busy" });
  const server = await startServer({ nodeUrl: busy });

  await expect(
    fetchProof(server, { token: await logIn(), ...REQUEST }),
  ).rejects.toMatchObject({ status: 503 });
});

test("a malformed request is refused", async () => {
  const server = await startServer();
  const post = async (path: string, body: string) =>
    (await fetch(`${server}${path}`, { method: "POST", body })).status;
  const token = await logIn();

  expect(await post("/salt", "not json")).toBe(400);
  expect(await post("/salt", "null")).toBe(400);
  expect(await post("/salt", "{}")).toBe(400);
  expect(await post("/prove", JSON.stringify({ token }))).toBe(400);
  const tooBig = {
    token,
    keyHash: `0x${"f".repeat(63)}`,
    validUntil: "0x1",
    randomness: "0x2",
  };
  expect(await post("/prove", JSON.stringify(tooBig))).toBe(400);
  expect(await post("/salt", "x".repeat(100_000))).toBe(413);
  expect(await post("/other", "{}")).toBe(404);
});

test("a failure of the server is not blamed on the token, and is logged with its reason but no secret", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const token = await logIn();

  // The provider does not give its keys
  const withoutKeys = await startServer({ keysStatus: 503 });
  await expect(fetchSalt(withoutKeys, token)).rejects.toThrow("500");

  // The token is good, but the prover fails
  const server = await startServer({ nodeUrl: await startFailingProver() });
  const salt = await fetchSalt(server, token);
  await expect(fetchProof(server, { token, ...REQUEST })).rejects.toThrow(
    "500",
  );

  expect(log).toHaveBeenCalledTimes(2);
  const logged = log.mock.calls
    .flat()
    .map((part) => inspect(part))
    .join();
  expect(logged).toContain("the login reverted");
  expect(logged).not.toContain(token);
  expect(logged).not.toContain(salt);
});
