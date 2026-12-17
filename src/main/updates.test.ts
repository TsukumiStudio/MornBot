import { expect, it } from "vitest";
import { newer } from "./updates";

it("正式版タグを数値で比較する", () => {
  expect(newer("0.2.9", "v0.2.10")).toBe(true);
  expect(newer("0.2.10", "0.2.9")).toBe(false);
  expect(newer("0.2.10", "v0.2.10")).toBe(false);
  expect(() => newer("0.2.10", "invalid")).toThrow();
});
