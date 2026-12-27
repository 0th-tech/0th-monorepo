import {
  issuerName,
  loginNonce,
  PROVER_BUSY,
  prove,
  ProverError,
  proveJwtCall,
} from "@0th/sdk";
import { createRemoteJWKSet, errors, exportJWK, jwtVerify } from "jose";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { json } from "node:stream/consumers";
import { CairoFelt252, num, type ProviderInterface } from "starknet";
import { userSalt } from "./salt.ts";

const MAX_BODY_BYTES = 16 * 1024;

// The provider's key list failed, which says nothing about the token
const KEY_LIST_ERRORS = [
  errors.JOSEError.code,
  errors.JWKSTimeout.code,
  errors.JWKSInvalid.code,
];

export type ServerConfig = {
  issuer: string;
  keysUrl: string;
  clientId: string;
  saltSeed: Buffer;
  loginChecker: string;
  proverUrl: string;
  provider: ProviderInterface;
};

type Body = Record<string, unknown>;

// The page caused this error, so its message is safe to send
class RequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createDappServer(config: ServerConfig): Server {
  const checkToken = tokenChecker(config);

  async function answer(request: IncomingMessage): Promise<object> {
    const route = `${request.method} ${request.url}`;
    if (route !== "POST /salt" && route !== "POST /prove") {
      throw new RequestError(404, "unknown route");
    }
    const body = await readBody(request);
    const token = readText(body, "token");
    const { userId, modulus, nonce } = await checkToken(token);
    const salt = userSalt(config.saltSeed, config, userId);
    if (route === "POST /salt") return { salt };

    const session = {
      keyHash: readFelt(body, "keyHash"),
      validUntil: readFelt(body, "validUntil"),
      randomness: readFelt(body, "randomness"),
    };
    // The login checker refuses this too, but only after a prover run of about 30 seconds
    if (nonce !== loginNonce(session)) {
      throw new RequestError(400, "the token does not name this key");
    }
    const call = proveJwtCall(config.loginChecker, {
      token,
      modulus,
      salt,
      ...session,
    });
    return prove(config.proverUrl, config.provider, call);
  }

  return createServer(async (request, response) => {
    let status = 200;
    let reply: object;
    try {
      reply = await answer(request);
    } catch (error) {
      if (error instanceof RequestError) {
        status = error.status;
        reply = { error: error.message };
      } else if (error instanceof ProverError && error.code === PROVER_BUSY) {
        status = 503;
        reply = { error: "the prover is busy" };
      } else {
        // Never log the request, since it holds the user's token
        console.error("request failed:", error);
        status = 500;
        reply = { error: "internal error" };
      }
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(reply));
  });
}

function tokenChecker({ issuer, keysUrl, clientId }: ServerConfig) {
  const keys = createRemoteJWKSet(new URL(keysUrl));
  const name = issuerName(issuer);

  return async (token: string) => {
    try {
      const { payload, key } = await jwtVerify(token, keys, {
        algorithms: ["RS256"],
        issuer: [name, `https://${name}`],
        audience: clientId,
        requiredClaims: ["sub", "exp"],
      });
      const { n } = await exportJWK(key);
      return { userId: payload.sub!, modulus: n!, nonce: payload.nonce };
    } catch (error) {
      if (
        error instanceof errors.JOSEError &&
        !KEY_LIST_ERRORS.includes(error.code)
      ) {
        throw new RequestError(401, `token refused: ${error.message}`);
      }
      throw error;
    }
  };
}

async function readBody(request: IncomingMessage): Promise<Body> {
  // Node reads no more than this length, and a request without one is refused
  const length = Number(request.headers["content-length"]);
  if (!(length <= MAX_BODY_BYTES)) {
    throw new RequestError(
      413,
      `the body must give its length, of at most ${MAX_BODY_BYTES} bytes`,
    );
  }
  // The parser's own error would quote the body
  const body: unknown = await json(request).catch(() => undefined);
  if (typeof body !== "object" || body === null) {
    throw new RequestError(400, "the body is not a JSON object");
  }
  return body as Body;
}

function readText(body: Body, name: string): string {
  const value = body[name];
  if (typeof value !== "string") {
    throw new RequestError(400, `${name} is not a text`);
  }
  return value;
}

function readFelt(body: Body, name: string): string {
  const value = readText(body, name);
  // CairoFelt252 also accepts plain text
  if (!num.isHex(value) || !CairoFelt252.is(value)) {
    throw new RequestError(400, `${name} is not a hexadecimal felt`);
  }
  return value;
}
