import {
  identity,
  loginNonce,
  proveJwtCall,
  providerKeyHash,
  rsaHint,
  toLimbs,
} from "@0th/sdk";
import { mkdir, writeFile } from "node:fs/promises";
import { CairoByteArray, CallData } from "starknet";
import wycheproof from "../../contracts/rsa/tests/data/wycheproof/rsa_signature_2048_sha256_test.json" with { type: "json" };
import { FakeProvider } from "../../../../tests/integration/test/starknet/fake-provider.ts";

const contracts = new URL("../../contracts/", import.meta.url);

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
  new URL("rsa/tests/data/wycheproof.txt", contracts),
  CallData.compile({ cases }).join("\n"),
);

const provider = new FakeProvider();
const { issuer, clientId, modulus } = provider;
const ISSUED_AT = 1760000000;
// An id made of digits, as real providers give
const userId = "123456789012345678901";
const salt = "0x5a17";
const session = {
  keyHash: "0x1234",
  validUntil: 1762646400,
  randomness: "0x5678",
};

const nonce = loginNonce(session);
const token = provider.logIn(userId, nonce, ISSUED_AT);
const otherToken = provider.logIn("other user", nonce, ISSUED_AT);

await mkdir(new URL("login_checker/tests/data/", contracts), {
  recursive: true,
});
await writeFile(
  new URL("login_checker/tests/data/login.txt", contracts),
  // Same order as the struct the test reads
  [
    ...CallData.compile({
      other_user_signed: CairoByteArray.fromText(
        otherToken.slice(0, otherToken.lastIndexOf(".")),
      ),
      expires_at: ISSUED_AT + 3600,
      identity: identity({ issuer, clientId, userId, salt }),
      provider_key_hash: providerKeyHash(issuer, modulus),
    }),
    ...CallData.toCalldata(
      proveJwtCall("0x0", { token, modulus, salt, ...session }).calldata,
    ),
  ].join("\n"),
);
