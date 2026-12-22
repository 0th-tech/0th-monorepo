import { buildDir, readBuild } from "../src/index.ts";
import { readdir } from "node:fs/promises";
import type { CompiledSierraCasm } from "starknet";

// The prover refuses any run that uses one of these
const REFUSED = ["ecdsa", "range_check96", "add_mod", "mul_mod"];

const files = (await readdir(buildDir)).filter((file) =>
  file.endsWith(".compiled_contract_class.json"),
);
if (files.length === 0) throw new Error(`no compiled class in ${buildDir}`);

for (const file of files) {
  const compiled: CompiledSierraCasm = await readBuild(file);
  const used = Object.values(compiled.entry_points_by_type)
    .flat()
    .flatMap(({ builtins }) => builtins);
  const refused = REFUSED.filter((builtin) => used.includes(builtin));
  if (refused.length > 0) {
    console.error(`${file} uses ${refused.join(", ")}, which cannot be proved`);
    process.exitCode = 1;
  }
}
