function version(tag: string) {
  if (typeof tag !== "string" || !/^v?\d+\.\d+\.\d+$/.test(tag)) throw Error();
  return tag.replace(/^v/, "");
}

export function newer(current: string, tag: string) {
  return version(tag).localeCompare(current, "en", { numeric: true }) > 0;
}

export async function latestRelease(): Promise<string | undefined> {
  const response = await fetch(
    "https://api.github.com/repos/TsukumiStudio/MornBot/releases/latest",
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "MornBot",
      },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (response.status === 404) return "";
  if (!response.ok) throw Error();
  const { tag_name: tag, assets } = await response.json();
  version(tag);
  // 自動更新用のメタデータを配布する版だけ electron-updater に渡す。
  if (
    assets?.some((asset: { name: string }) => asset.name === "latest-mac.yml")
  )
    return;
  return tag;
}
