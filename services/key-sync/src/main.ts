import { rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { GOOGLE_KEYS_URL } from "@0th/protocol";
import { logger } from "starknet";
import { keySync, starknetRegistry } from "./sync.ts";

const EVERY_MS = 60 * 60 * 1000;
// Read by compose's healthcheck
const HEALTHY = "/tmp/healthy";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run it from the root`);
  return value;
}

logger.setLogLevel("ERROR");
const pass = keySync(
  starknetRegistry({
    rpcUrl: need("RPC_URL"),
    address: need("REGISTRY_ADDRESS"),
    admin: {
      address: need("ADMIN_ADDRESS"),
      privateKey: need("ADMIN_PRIVATE_KEY"),
    },
  }),
  GOOGLE_KEYS_URL,
);

async function run(): Promise<boolean> {
  const at = new Date().toISOString();
  try {
    const { served, renewed } = await pass();
    const names = renewed.map((key) => key.kid).join(" ");
    console.log(
      `${at} ${served.length} key(s) served, ${renewed.length} renewed ${names}`,
    );
    return true;
  } catch (e) {
    console.error(`${at} pass failed: ${e}`);
    return false;
  }
}

if (process.argv.includes("--once")) {
  if (!(await run())) process.exitCode = 1;
} else {
  for (;;) {
    if (await run()) writeFileSync(HEALTHY, "");
    else rmSync(HEALTHY, { force: true });
    await sleep(EVERY_MS);
  }
}
