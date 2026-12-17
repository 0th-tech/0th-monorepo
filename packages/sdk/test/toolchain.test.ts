import { expect, test } from "vitest";

// Stub test that only shows Vitest runs, until the sdk has real tests
test("vitest runs a typescript test", () => {
  expect(1 + 1).toBe(2);
});
