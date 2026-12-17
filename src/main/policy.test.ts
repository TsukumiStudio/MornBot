import { expect, it } from "vitest";
import { allowed, cost, mask } from "./policy";
it("予約分を含めて上限を守る", () => {
  expect(allowed(2994000, 69994000, 1499, 39999, 9)).toBe(true);
  for (const row of [
    [2994001, 0, 0, 0, 0],
    [0, 69994001, 0, 0, 0],
    [0, 0, 1500, 0, 0],
    [0, 0, 0, 40000, 0],
    [0, 0, 0, 0, 10],
  ])
    expect(allowed(...(row as [number, number, number, number, number]))).toBe(
      false,
    );
  expect(cost(8000, 1024)).toBe(4960);
});
it("URL と認証情報を伏せる", () =>
  expect(mask("token: abc https://example.org/path")).toBe(
    "[非表示] [非表示]",
  ));
