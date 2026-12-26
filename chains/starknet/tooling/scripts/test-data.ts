import { rsaHint, toLimbs } from "@0th/sdk";
import { writeFile } from "node:fs/promises";
import { CairoByteArray, CallData } from "starknet";
import wycheproof from "../../contracts/rsa/tests/data/wycheproof/rsa_signature_2048_sha256_test.json" with { type: "json" };

// All 257 cases in one test need 6 GiB of memory and 20 seconds
const CASES_PER_KIND = 3;

const cases = wycheproof.testGroups
  // Providers sign with the exponent 65537, the only one the contract accepts
  .filter(({ publicKey }) => publicKey.publicExponent === "010001")
  .flatMap(({ publicKey, tests }) => {
    const modulus = BigInt(`0x${publicKey.modulus}`);
    const kinds = Map.groupBy(tests, ({ flags }) => flags.join());
    return [...kinds.values()]
      .flatMap((kind) => kind.slice(0, CASES_PER_KIND))
      .map(({ tcId, msg, sig, result }) => ({
        id: tcId,
        // An acceptable case uses a non-standard padding, which the contract refuses
        valid: result === "valid",
        message: new CairoByteArray(Buffer.from(msg, "hex")),
        modulus: toLimbs(modulus),
        hint: rsaHint(BigInt(`0x${sig || "0"}`), modulus),
      }));
  });

await writeFile(
  new URL("../../contracts/rsa/tests/data/wycheproof.txt", import.meta.url),
  CallData.compile({ cases }).join("\n"),
);
