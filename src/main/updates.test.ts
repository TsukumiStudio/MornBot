import { expect, it, vi } from "vitest";
import { newer, latestRelease } from "./updates";

it("正式版タグを数値で比較する", () => {
  expect(newer("0.2.9", "v0.2.10")).toBe(true);
  expect(newer("0.2.10", "0.2.9")).toBe(false);
  expect(newer("0.2.10", "v0.2.10")).toBe(false);
  expect(() => newer("0.2.10", "invalid")).toThrow();
});

it("GitHub にログインせず公開中の正式版だけを調べる", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ tag_name: "v0.2.6" }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ tag_name: "nightly" }))
    .mockResolvedValueOnce(
      Response.json({
        tag_name: "v0.2.7",
        assets: [{ name: "latest-mac.yml" }],
      }),
    );
  vi.stubGlobal("fetch", request);
  try {
    await expect(latestRelease()).resolves.toBe("v0.2.6");
    const [url, options] = request.mock.calls[0];
    expect(url).toBe(
      "https://api.github.com/repos/TsukumiStudio/MornBot/releases/latest",
    );
    expect(new Headers(options.headers).has("Authorization")).toBe(false);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    await expect(latestRelease()).resolves.toBe("");
    await expect(latestRelease()).rejects.toThrow();
    await expect(latestRelease()).rejects.toThrow();
    await expect(latestRelease()).resolves.toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
