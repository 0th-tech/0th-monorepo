const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SYNC_EVERY = 10 * MINUTE;
// The registry forgets a key 30 days after its last renewal
const RENEW_EVERY = 24 * HOUR;

export type Key = { issuer: string; id: string; hash: string };

// Reading the keys is free, but each renewal costs a fee
export function keySync(
  readKeys: () => Promise<Key[]>,
  renew: (keys: Key[]) => Promise<void>,
): () => Promise<void> {
  const renewedAt = new Map<string, number>();
  return async () => {
    const now = Date.now();
    const due = (await readKeys()).filter(
      ({ hash }) => now - (renewedAt.get(hash) ?? 0) >= RENEW_EVERY,
    );
    if (due.length === 0) return;
    await renew(due);
    for (const { hash } of due) renewedAt.set(hash, now);
  };
}

export async function repeat(sync: () => Promise<void>): Promise<never> {
  while (true) {
    try {
      await sync();
    } catch (error) {
      console.error("key sync failed, next try in 10 minutes:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, SYNC_EVERY));
  }
}
