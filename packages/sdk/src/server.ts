// Client of the dapp's server (services/server)
import type { Login } from "./google.ts";
import type { Proof } from "./session.ts";

const hex = (value: bigint) => `0x${value.toString(16)}`;

/** The server answers 403 for a letter only a new login can replace, 500 for a failure a retry can fix */
export class ServerError extends Error {
  status: number;

  constructor(route: string, status: number, reason: unknown) {
    super(`${route}: ${status} ${reason}`);
    this.name = "ServerError";
    this.status = status;
  }
}

async function post(serverUrl: string, route: string, body: object) {
  const res = await fetch(`${serverUrl}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(`cannot reach the dapp's server at ${serverUrl}`);
  });
  // An unknown route answers with an empty body, a failed one with {error}
  const answer = (await res.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!res.ok)
    throw new ServerError(route, res.status, answer.error ?? res.statusText);
  return answer;
}

/** The user's account. The server deploys and funds it at the first login */
export async function deployAccount(
  serverUrl: string,
  jwt: string,
): Promise<string> {
  const { address } = await post(serverUrl, "/deploy", { jwt });
  if (typeof address !== "string")
    throw new Error("/deploy: the answer has no address");
  return address;
}

/** The proof that the letter names this device key. The server takes 20-40 s */
export async function proveLogin(
  serverUrl: string,
  { jwt, deviceKey, expiry, randomness }: Login & { jwt: string },
): Promise<Proof> {
  const { proof, proof_facts } = await post(serverUrl, "/prove", {
    jwt,
    device_key: hex(deviceKey.publicKey),
    expiry: hex(expiry),
    randomness: hex(randomness),
  });
  if (typeof proof !== "string" || !Array.isArray(proof_facts))
    throw new Error("/prove: the answer has no proof");
  return { proof, proofFacts: proof_facts.map(String) };
}
