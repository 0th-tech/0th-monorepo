import { expect, test } from "vitest";
import { userIdOf } from "../src/index.ts";

function base64url(text: string) {
  return new TextEncoder()
    .encode(text)
    .toBase64({ alphabet: "base64url", omitPadding: true });
}

test("the user id is the sub claim, read as text even when it looks like a number", () => {
  const payload = base64url(JSON.stringify({ sub: "123456789012345678901" }));

  expect(userIdOf(`${base64url("{}")}.${payload}.signature`)).toBe(
    "123456789012345678901",
  );
});

test("a token without a user id is refused", () => {
  const payload = base64url(JSON.stringify({ sub: 12 }));

  expect(() => userIdOf(`header.${payload}.signature`)).toThrow("sub");
  expect(() => userIdOf("not a token")).toThrow();
});
