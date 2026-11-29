import { packClaims } from "./identity.ts";

export type LetterClaims = {
  aud: string;
  sub: string;
  nonce: string;
  iat: number;
};
export type LoginSession = {
  sessionKey: bigint;
  expiry: bigint;
  secret: bigint;
};

export function loginInputs(
  letter: LetterClaims,
  session: LoginSession,
  salt: bigint,
  keyHash: bigint,
) {
  const claims = packClaims(letter.aud, letter.sub);
  return {
    key_hash: String(keyHash),
    iat: String(letter.iat),
    session_key: String(session.sessionKey),
    expiry: String(session.expiry),
    aud: claims.aud.map(String),
    aud_len: String(claims.audLength),
    sub: claims.sub.map(String),
    sub_len: String(claims.subLength),
    salt: String(salt),
    nonce: letter.nonce,
    secret: String(session.secret),
  };
}
