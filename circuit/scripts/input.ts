import { writeFileSync } from "node:fs";
import { loginInputs } from "@0th/protocol";
import { CLAIMS, SALT, SESSION, providerKey, sign } from "./letter.ts";

const input = loginInputs(sign(CLAIMS), providerKey, SESSION, SALT);
writeFileSync(
  new URL("../fixtures/input.json", import.meta.url),
  `${JSON.stringify(input)}\n`,
);
