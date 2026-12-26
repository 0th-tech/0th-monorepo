import { generateKeyPairSync, sign } from "node:crypto";

function encode(part: object): string {
  return Buffer.from(JSON.stringify(part)).toString("base64url");
}

// FAKE provider, which signs tokens as a real one does, with a new key each run
export class FakeProvider {
  readonly issuer = "https://provider.test";
  // As long as a real one, since Cairo stores a text over 31 bytes in several parts
  readonly clientId =
    "123456789012-0123456789abcdefghijklmnopqrstuv.apps.login.provider.test";
  readonly #keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  // A real provider publishes it in this form too, in its key list
  readonly modulus = this.#keys.publicKey.export({ format: "jwk" }).n!;

  logIn(
    userId: string,
    nonce: string,
    issuedAt = Math.floor(Date.now() / 1000),
  ): string {
    const header = { alg: "RS256", kid: "test key", typ: "JWT" };
    const claims = {
      iss: this.issuer,
      azp: this.clientId,
      aud: this.clientId,
      sub: userId,
      // A user picks their own name, so it may try to pass for another claim
      name: 'Eve","sub":"1',
      email_verified: true,
      nonce,
      iat: issuedAt,
      exp: issuedAt + 3600,
    };
    const signed = `${encode(header)}.${encode(claims)}`;
    const signature = sign(
      "sha256",
      Buffer.from(signed),
      this.#keys.privateKey,
    );
    return `${signed}.${signature.toString("base64url")}`;
  }
}
