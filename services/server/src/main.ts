import { loginInputs, loginNonce } from "@0th/protocol";
import { createRemoteJWKSet, exportJWK } from "jose";
import { loadCircuit, prove } from "./prove.ts";
import { readLetter, saltFrom } from "./salt.ts";
import { Refusal, need, serve } from "./serve.ts";

// The witness generator reduces a value modulo this order without an error, so a larger value would be proved as another number
const BN254_ORDER =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

function field(name: string, x: unknown) {
  if (
    typeof x !== "string" ||
    !/^(0x[0-9a-f]+|\d+)$/i.test(x) ||
    BigInt(x) >= BN254_ORDER
  )
    throw new Refusal(400, `${name} must be a BN254 field element`);
  return BigInt(x);
}

const circuit = await loadCircuit(need("CIRCUIT_DIR"));
const seed = need("SEED");
const clientId = need("GOOGLE_CLIENT_ID");
const providerKeys = createRemoteJWKSet(
  new URL(process.env.JWKS_URL || "https://www.googleapis.com/oauth2/v3/certs"),
);

serve(
  {
    "/prove": async ({ jwt, session_key, expiry, secret }) => {
      if (typeof jwt !== "string")
        throw new Refusal(400, "jwt must be a string");
      const session = {
        sessionKey: field("session_key", session_key),
        expiry: field("expiry", expiry),
        secret: field("secret", secret),
      };
      const letter = await readLetter(providerKeys, clientId, jwt);
      // Refused here with a clear error, before the witness generator fails on it
      const nonce = loginNonce(
        session.sessionKey,
        session.expiry,
        session.secret,
      );
      if (letter.nonce !== nonce)
        throw new Refusal(403, "letter does not name this session key");

      const key = await exportJWK(letter.key);
      const salt = saltFrom(seed, clientId, letter.sub);
      let input;
      try {
        input = loginInputs(jwt, key, session, salt);
      } catch (e) {
        // The letter or its key is outside what the circuit can check
        throw new Refusal(403, String(e));
      }
      return prove(circuit, input);
    },
    "/salt": async ({ jwt }) => {
      if (typeof jwt !== "string")
        throw new Refusal(400, "jwt must be a string");
      const { sub } = await readLetter(providerKeys, clientId, jwt);
      return { salt: String(saltFrom(seed, clientId, sub)) };
    },
  },
  Number(need("SERVER_PORT")),
);
