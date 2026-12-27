import { num } from "starknet";
import type { Proved } from "./login.ts";
import type { SessionRequest } from "./provider-token.ts";

// The page tells "log in again" (401) from "try later" (503) by the status
export class ServerError extends Error {
  readonly status: number;

  constructor(url: string, status: number, text: string) {
    super(`${url}: HTTP ${status} ${text}`);
    this.status = status;
  }
}

// The salt is part of the account address, so the page needs it to show the address
export async function fetchSalt(
  serverUrl: string,
  token: string,
): Promise<string> {
  const { salt } = await post(`${serverUrl}/salt`, { token });
  return salt;
}

export function fetchProof(
  serverUrl: string,
  {
    token,
    keyHash,
    validUntil,
    randomness,
  }: SessionRequest & { token: string },
): Promise<Proved> {
  return post(`${serverUrl}/prove`, {
    token,
    keyHash,
    // JSON cannot hold a bigint
    validUntil: num.toHex(validUntil),
    randomness,
  });
}

async function post(url: string, body: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new ServerError(url, response.status, await response.text());
  }
  return response.json();
}
