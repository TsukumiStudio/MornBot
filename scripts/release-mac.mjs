import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { signAsync } from "@electron/osx-sign";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const appName = pkg.productName + ".app";
const label = pkg.productName + "-" + pkg.version + "-mac-" + process.arch;
let stage = "実行環境の確認";
function run(file, ...args) {
  return execFileSync(file, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 900000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
  }).trim();
}
function credentials() {
  const dir = join(homedir(), ".mornAI");
  const key = join(dir, "asc-api-key.p8");
  if (!existsSync(key)) throw Error();
  const read = (name) => readFileSync(join(dir, name), "utf8").trim();
  const ids = run(
    "/usr/bin/security",
    "find-identity",
    "-v",
    "-p",
    "codesigning",
  );
  const matches = [
    ...ids.matchAll(
      /([A-F0-9]{40}) "Developer ID Application: .*?\(([A-Z0-9]+)\)"/g,
    ),
  ];
  if (new Set(matches.map((m) => m[2])).size !== 1) throw Error();
  return {
    identity: matches[0][1],
    team: matches[0][2],
    auth: [
      "--key",
      key,
      "--key-id",
      read("asc-api-key-id"),
      "--issuer",
      read("asc-issuer-id"),
    ],
  };
}
function verifySignature(app, team) {
  stage = "アプリの識別子とバージョンの確認";
  const info = (k) =>
    run(
      "/usr/bin/plutil",
      "-extract",
      k,
      "raw",
      "-o",
      "-",
      join(app, "Contents/Info.plist"),
    );
  if (
    info("CFBundleIdentifier") !== pkg.build.appId ||
    info("CFBundleShortVersionString") !== pkg.version
  )
    throw Error();
  stage = "Developer ID 署名の検証";
  run("/usr/bin/codesign", "--verify", "--deep", "--strict", app);
  // codesign の署名情報は標準エラーに出る。発行先や証明書番号は表示しない。
  const details = run(
    "/bin/sh",
    "-c",
    '/usr/bin/codesign -dvvv "$1" 2>&1',
    "verify",
    app,
  );
  if (
    !details.includes("Authority=Developer ID Application:") ||
    !details.includes("Timestamp=") ||
    !details.includes("runtime") ||
    (team && !details.includes("TeamIdentifier=" + team))
  )
    throw Error();
}
function verify(app, team) {
  verifySignature(app, team);
  stage = "公証チケットの検証";
  run("/usr/bin/xcrun", "stapler", "validate", app);
  stage = "Gatekeeper の検証";
  run("/usr/sbin/spctl", "--assess", "--type", "execute", app);
  if (existsSync("/usr/bin/syspolicy_check"))
    run("/usr/bin/syspolicy_check", "distribution", app);
}
function verifyZip(zip, team) {
  const dir = mkdtempSync(join(tmpdir(), "mornbot-verify-"));
  try {
    stage = "配布 ZIP の展開";
    run("/usr/bin/ditto", "-x", "-k", zip, dir);
    const app = join(dir, appName);
    // 検証用コピーだけにダウンロード属性を追加する。
    run(
      "/usr/bin/xattr",
      "-w",
      "com.apple.quarantine",
      [
        "0083",
        Math.floor(Date.now() / 1000).toString(16),
        "MornBotQA",
        randomUUID(),
      ].join(";"),
      app,
    );
    verify(app, team);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function zipApp(app, path) {
  run("/usr/bin/ditto", "-c", "-k", "--keepParent", app, path);
}
function notarize(upload, target, auth) {
  stage = "Apple 公証";
  const result = JSON.parse(
    run(
      "/usr/bin/xcrun",
      "notarytool",
      "submit",
      upload,
      "--wait",
      "--timeout",
      "12m",
      "--no-s3-acceleration",
      "--output-format",
      "json",
      ...auth,
    ),
  );
  if (result.status !== "Accepted") throw Error();
  stage = "公証チケットの添付";
  run("/usr/bin/xcrun", "stapler", "staple", target);
}
function verifyDmg(dmg, team) {
  stage = "ディスクイメージの署名と公証の検証";
  run("/usr/bin/codesign", "--verify", "--strict", dmg);
  run("/usr/bin/xcrun", "stapler", "validate", dmg);
  run(
    "/usr/sbin/spctl",
    "--assess",
    "--type",
    "open",
    "--context",
    "context:primary-signature",
    dmg,
  );
  const mount = mkdtempSync(join(tmpdir(), "mornbot-mount-"));
  let mounted = false;
  try {
    run(
      "/usr/bin/hdiutil",
      "attach",
      "-readonly",
      "-nobrowse",
      "-noautoopen",
      "-mountpoint",
      mount,
      dmg,
    );
    mounted = true;
    verify(join(mount, appName), team);
  } finally {
    if (mounted) run("/usr/bin/hdiutil", "detach", mount);
    rmdirSync(mount);
  }
}
function releaseDmg() {
  stage = "署名済みアプリと証明書の確認";
  const { identity, team, auth } = credentials();
  const out = resolve("dist", "release", label);
  const app = join(out, appName);
  verify(app, team);
  const dest = join(out, label + ".dmg");
  stage = "DMG 出力先の確認";
  if (existsSync(dest)) throw Error();
  const work = mkdtempSync(join(out, ".dmg-"));
  try {
    const payload = join(work, "payload");
    const dmg = join(work, basename(dest));
    run("/usr/bin/ditto", app, join(payload, appName));
    symlinkSync("/Applications", join(payload, "Applications"));
    stage = "DMG の作成と署名";
    run(
      "/usr/bin/hdiutil",
      "create",
      "-volname",
      pkg.productName + " " + pkg.version,
      "-srcfolder",
      payload,
      "-format",
      "UDZO",
      "-fs",
      "HFS+",
      dmg,
    );
    run(
      "/usr/bin/codesign",
      "--force",
      "--timestamp",
      "--sign",
      identity,
      "--identifier",
      pkg.build.appId + ".dmg",
      dmg,
    );
    notarize(dmg, dmg, auth);
    verifyDmg(dmg, team);
    renameSync(dmg, dest);
    console.log("DMG と収録アプリを検証済み", dest);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
async function release() {
  stage = "Developer ID 証明書と公証用の鍵の確認";
  const { identity, team, auth } = credentials();
  const out = resolve("dist", "release");
  mkdirSync(out, { recursive: true });
  const dest = join(out, label);
  stage = "出力先の確認（同じバージョンの上書きは禁止）";
  if (existsSync(dest)) throw Error();
  const work = mkdtempSync(join(tmpdir(), "mornbot-build-"));
  const staging = mkdtempSync(join(out, ".staging-"));
  try {
    stage = "Electron のパッケージ作成";
    run(
      resolve("node_modules/.bin/electron-builder"),
      "--mac",
      "--dir",
      "--publish",
      "never",
      "-c.directories.output=" + join(work, "pack"),
    );
    const app = join(
      work,
      "pack",
      process.arch === "arm64" ? "mac-arm64" : "mac",
      appName,
    );
    stage = "Developer ID 署名";
    console.log(stage);
    await signAsync({
      app,
      platform: "darwin",
      identity,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      optionsForFile: () => ({ hardenedRuntime: true }),
    });
    verifySignature(app, team);
    stage = "Apple 公証";
    console.log(stage);
    const upload = join(work, "upload.zip");
    zipApp(app, upload);
    notarize(upload, app, auth);
    verify(app, team);
    stage = "配布ファイルの作成";
    const zip = join(staging, label + "-notarized.zip");
    zipApp(app, zip);
    verifyZip(zip, team);
    run("/usr/bin/ditto", app, join(staging, appName));
    verify(join(staging, appName), team);
    const hash = createHash("sha256").update(readFileSync(zip)).digest("hex");
    renameSync(staging, dest);
    console.log("署名・公証を検証済み", join(dest, basename(zip)));
    console.log("SHA-256", hash);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}
try {
  if (process.platform !== "darwin") throw Error();
  const args = process.argv.slice(2);
  if (!args.length) await release();
  else if (args.length === 1 && args[0] === "--dmg") releaseDmg();
  else if (args.length === 2 && args[0] === "--verify") {
    const path = resolve(args[1]);
    if (path.endsWith(".app")) verify(path);
    else if (path.endsWith(".dmg")) verifyDmg(path);
    else if (path.endsWith(".zip")) verifyZip(path);
    else throw Error();
    console.log("署名・公証・Gatekeeper の検証に合格しました");
  } else throw Error();
} catch {
  console.error(stage + "に失敗しました。配布を中止します。");
  process.exitCode = 1;
}
