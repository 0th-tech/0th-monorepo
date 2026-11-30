import { rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { providerKeys } from "./keys.ts";
import { keyRenewer } from "./registry.ts";

function need(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// The provider's key set carries no expiry, so its keys are renewed every hour, well inside the registry's 30 days
const EVERY_MS = 60 * 60 * 1000;

// compose's healthcheck reads this file, which exists while the last pass succeeded
const HEALTHY = "/tmp/healthy";

const jwksUrl =
  process.env.JWKS_URL || "https://www.googleapis.com/oauth2/v3/certs";
const renewKeys = keyRenewer({
  rpcUrl: need("RPC_URL"),
  registry: need("REGISTRY_ADDRESS"),
  adminAddress: need("REGISTRY_ADMIN_ADDRESS"),
  adminPrivateKey: need("REGISTRY_ADMIN_PRIVATE_KEY"),
});

async function pass() {
  try {
    const keys = await providerKeys(jwksUrl);
    await renewKeys(keys);
    writeFileSync(HEALTHY, "");
    console.log(`${new Date().toISOString()} ${keys.length} key(s) renewed`);
  } catch (error) {
    rmSync(HEALTHY, { force: true });
    console.error(`${new Date().toISOString()} ${error}`);
  }
}

for (;;) {
  await pass();
  await sleep(EVERY_MS);
}
