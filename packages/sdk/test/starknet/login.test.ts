import { afterEach, expect, test, vi } from "vitest";
import { defaultExpiry } from "../../src/index.ts";

afterEach(() => void vi.useRealTimers());

test("the default expiry is 30 days away, rounded up to the day", () => {
  vi.useFakeTimers({ now: new Date("2026-03-01T15:04:05Z") });

  const expiry = new Date(defaultExpiry() * 1000);

  expect(expiry.toISOString()).toBe("2026-04-01T00:00:00.000Z");
});
