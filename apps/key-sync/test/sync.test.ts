import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { keySync, repeat } from "../src/sync.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const OLD = { issuer: "https://provider.test", id: "old", hash: "0x1" };
const NEW = { issuer: "https://provider.test", id: "new", hash: "0x2" };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("a new key is renewed at once, and a known key once a day", async () => {
  const readKeys = vi.fn(async () => [OLD]);
  const renew = vi.fn(async () => {});
  const sync = keySync(readKeys, renew);

  await sync();
  expect(renew).toHaveBeenLastCalledWith([OLD]);

  // The provider publishes a second key an hour later
  vi.advanceTimersByTime(HOUR);
  readKeys.mockResolvedValue([OLD, NEW]);
  await sync();
  expect(renew).toHaveBeenLastCalledWith([NEW]);

  // Nothing is due, so no transaction is paid
  vi.advanceTimersByTime(HOUR);
  await sync();
  expect(renew).toHaveBeenCalledTimes(2);

  vi.advanceTimersByTime(22 * HOUR);
  await sync();
  expect(renew).toHaveBeenLastCalledWith([OLD]);
});

test("a key whose renewal failed is still due", async () => {
  const renew = vi.fn(async () => {}).mockRejectedValueOnce(new Error("offline"));
  const sync = keySync(async () => [OLD], renew);

  await expect(sync()).rejects.toThrow("offline");
  await sync();

  expect(renew).toHaveBeenCalledTimes(2);
});

test("a sync runs every 10 minutes, also after a failure", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sync = vi.fn(async () => {}).mockRejectedValueOnce(new Error("offline"));
  void repeat(sync);

  await vi.advanceTimersByTimeAsync(9 * MINUTE);
  expect(sync).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(sync).toHaveBeenCalledTimes(2);
});
