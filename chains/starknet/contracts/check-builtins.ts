// Fails when a compiled contract can use a builtin that StarkWare's SNIP-36 prover refuses: such a
// contract passes its tests here but cannot run in a proof
import { readdirSync, readFileSync } from "node:fs";

// The prover's UNSUPPORTED_BUILTINS at APOLLO-0.14.4-RC.14 (sequencer,
// starknet_transaction_prover/src/proving/prover.rs): check it again when PROVER_VERSION changes
const REFUSED = new Set(["ecdsa", "range_check96", "add_mod", "mul_mod"]);

type CompiledClass = {
  entry_points_by_type: Record<string, { builtins: string[] }[]>;
};

const dir = new URL("target/release/", import.meta.url);
const files = readdirSync(dir).filter((f) =>
  f.endsWith(".compiled_contract_class.json"),
);
if (files.length === 0)
  throw new Error("no compiled contracts: run make build");

let refused = false;
for (const file of files) {
  const { entry_points_by_type }: CompiledClass = JSON.parse(
    readFileSync(new URL(file, dir), "utf8"),
  );
  const used = new Set(
    Object.values(entry_points_by_type).flatMap((points) =>
      points.flatMap((point) => point.builtins),
    ),
  );
  const bad = [...used].filter((builtin) => REFUSED.has(builtin));
  if (bad.length > 0) {
    console.error(`${file}: the prover refuses ${bad.join(", ")}`);
    refused = true;
  }
}
if (refused) process.exit(1);
console.log(`${files.length} contracts use only builtins the prover accepts`);
