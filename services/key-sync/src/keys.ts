import { type ProviderKey, keyHash } from "@0th/protocol";

// Google publishes its next key ahead of a rotation, so every key the provider serves is renewed
export async function providerKeys(jwksUrl: string) {
  const res = await fetch(jwksUrl).catch((cause) => {
    throw new Error("cannot reach the provider's key set", { cause });
  });
  if (!res.ok) throw new Error(`the provider's key set answered ${res.status}`);
  const { keys } = (await res.json()) as {
    keys?: (ProviderKey & { alg?: string; kid?: string })[];
  };
  if (!Array.isArray(keys))
    throw new Error("the provider's key set holds no keys");
  // The login circuit checks RS256 seals only
  const hashes = keys
    .filter((key) => key.alg === "RS256")
    .flatMap((key) => {
      try {
        return [keyHash(key)];
      } catch (error) {
        // A key the circuit cannot check must not stop the renewal of the others
        console.error(
          `${new Date().toISOString()} key ${key.kid} skipped: ${error}`,
        );
        return [];
      }
    });
  if (!hashes.length)
    throw new Error("the provider serves no key the circuit can check");
  return hashes;
}
