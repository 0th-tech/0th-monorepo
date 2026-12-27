import { bytesFromBase64url } from "./base64url.ts";

// The page does not check the token: the dapp's server and the login checker do
export function userIdOf(token: string): string {
  const [, payload] = token.split(".");
  if (payload === undefined) throw new Error("the token has no payload");
  const { sub } = JSON.parse(
    new TextDecoder().decode(bytesFromBase64url(payload)),
  );
  if (typeof sub !== "string") throw new Error("the token has no sub claim");
  return sub;
}
