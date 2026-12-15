import { expect, test } from "bun:test";
import { retryAfter } from "./admission";

test("submission cooldown survives a request-window rollover", () => {
  expect(retryAfter("a", false, 0)).toBe(0);
  expect(retryAfter("a", true, 59_000)).toBe(0);
  expect(retryAfter("a", true, 59_000)).toBe(15);
  expect(retryAfter("a", true, 60_000)).toBe(14);
  expect(retryAfter("b", true, 60_000)).toBe(0);
  expect(retryAfter("a", true, 74_000)).toBe(0);
});

test("anonymous API budget renews after one minute", () => {
  for (let i = 0; i < 120; i++) expect(retryAfter("c", false, 100)).toBe(0);
  expect(retryAfter("c", false, 100)).toBe(60);
  expect(retryAfter("c", false, 60_100)).toBe(0);
});
