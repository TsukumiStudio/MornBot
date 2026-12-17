import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

export function newer(current: string, tag: string) {
  if (!/^v?\d+\.\d+\.\d+$/.test(tag)) throw Error();
  const version = tag.replace(/^v/, "");
  return version.localeCompare(current, "en", { numeric: true }) > 0;
}

// 非公開リポジトリの認証は GitHub CLI に任せる。
export async function latestRelease() {
  const gh = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"].find((p) =>
    existsSync(p),
  );
  if (!gh) return;
  const { stdout } = await promisify(execFile)(
    gh,
    [
      "release",
      "list",
      "-R",
      "github.com/TsukumiStudio/MornBot",
      "--exclude-drafts",
      "--exclude-pre-releases",
      "--limit",
      "1",
      "--json",
      "tagName",
      "--jq",
      ".[0].tagName // empty",
    ],
    { timeout: 15000 },
  );
  return stdout.trim();
}
