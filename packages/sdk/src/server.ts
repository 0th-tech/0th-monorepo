// The server answers 403 for a letter that a new login must replace, and 500 for a failure a retry
// can get past
const FAILURES: Record<number, string> = {
  400: "refused the request",
  403: "refused the letter",
  413: "refused the request",
};

async function post<T>(url: string, input: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => {
    throw new Error(`cannot reach ${url}`);
  });
  if (!res.ok) {
    // An unknown route answers with an empty body, a failed one with { error }
    const body: unknown = await res.json().catch(() => undefined);
    const error =
      typeof body === "object" && body !== null && "error" in body
        ? String(body.error)
        : `${res.status} ${res.statusText}`;
    throw new Error(`${url} ${FAILURES[res.status] ?? "failed"}: ${error}`);
  }
  return (await res.json()) as T;
}

export const prove = (serverUrl: string, input: Record<string, string>) =>
  post<{ proof: string[]; identity: string }>(`${serverUrl}/prove`, input);

// The salt is the dev's server's to derive, so knowing a user's sub is not enough to find their account
export const fetchSalt = async (serverUrl: string, jwt: string) =>
  BigInt((await post<{ salt: string }>(`${serverUrl}/salt`, { jwt })).salt);
