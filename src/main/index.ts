import { latestRelease, newer } from "./updates";
import { push, register } from "./push";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  Tray,
  nativeImage,
  globalShortcut,
} from "electron";
import { join } from "node:path";
import { Store } from "./store";
import { Runtime } from "./runtime";
import { listen, webhook, url, type Rpc } from "./network";
import { key, saveKey } from "./agent";
import { DeckError, safe } from "./deck";
let tray: Tray | undefined,
  quitting = false;
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(async () => {
    app.setName("MornBot");
    const windows = new Set<BrowserWindow>();
    function createWindow() {
      const window = new BrowserWindow({
        width: 1130,
        height: 770,
        minWidth: 720,
        minHeight: 560,
        title: "MornBot",
        webPreferences: {
          preload: join(import.meta.dirname, "../preload/index.cjs"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      windows.add(window);
      window.once("closed", () => windows.delete(window));
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (e) => e.preventDefault());
      if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged)
        void window.loadURL(process.env.ELECTRON_RENDERER_URL);
      else
        void window.loadFile(
          join(import.meta.dirname, "../renderer/index.html"),
        );
      return window;
    }
    const win = createWindow();
    const show = () => {
      win.show();
      win.focus();
    };
    app.on("activate", show);
    app.on("second-instance", show);
    if (process.platform === "win32") {
      win.on("closed", () => app.quit());
      return;
    }
    const root = app.getPath("userData");
    let remote: Awaited<ReturnType<typeof listen>> | undefined;
    const s = new Store(join(root, "morn.sqlite"), (b, alert) => {
      for (const w of windows)
        if (!w.isDestroyed()) w.webContents.send("changed");
      remote?.changed();
      const count = s.one(
        "SELECT count(*) n FROM cards WHERE answer IS NULL",
      ).n;
      app.setBadgeCount(count);
      if (alert) push(count);
      if (alert && Notification.isSupported()) {
        const note = new Notification({
          title: "MornBot",
          body: b + " に新しいお知らせがあります",
        });
        note.on("click", show);
        note.show();
      }
    });
    const rt = new Runtime(s, root);
    rt.enabled = s.get("paid") === "1" && !!key();
    const confirm = async (message: string, detail: string) =>
      (
        await dialog.showMessageBox(win, {
          type: "question",
          message,
          detail,
          buttons: ["取り消す", "許可"],
          defaultId: 0,
          cancelId: 0,
        })
      ).response === 1;
    let status = app.isPackaged
      ? "更新を確認中…"
      : "配布版で更新を確認できます";
    let checking = false;
    let announced = "";
    async function checkUpdates() {
      if (!app.isPackaged || checking) return;
      checking = true;
      try {
        status = await checkRelease();
      } catch {
        status =
          "更新を確認できません。通信と GitHub CLI のログイン、リポジトリの閲覧権限を確認してください。";
      } finally {
        checking = false;
        win.webContents.send("changed");
      }
    }
    async function checkRelease() {
      const tag = await latestRelease();
      if (tag !== undefined) {
        if (!tag) return "GitHub に正式リリースはありません";
        if (!newer(app.getVersion(), tag)) return "最新のバージョンです";
        const message = "GitHub Releases で " + tag + " を入手できます";
        if (announced !== tag && Notification.isSupported()) {
          new Notification({ title: "MornBot の更新", body: message }).show();
          announced = tag;
        }
        return message;
      }
      const { default: updater } = await import("electron-updater");
      const u = updater.autoUpdater;
      u.logger = null;
      u.autoDownload = false;
      u.autoInstallOnAppQuit = false;
      const found = await u.checkForUpdates();
      if (!found) throw Error();
      if (!found.isUpdateAvailable) return "最新のバージョンです";
      if (
        !(await confirm(
          "更新しますか？",
          "ダウンロード後、作業がなければ再起動します",
        ))
      )
        return "新しいバージョンがあります";
      await u.downloadUpdate();
      if (
        rt.active.size ||
        rt.jobs.locks.size ||
        s.one("SELECT bot FROM jobs LIMIT 1")
      )
        return "作業中のため再起動を保留しました";
      quitting = true;
      u.quitAndInstall();
      return "";
    }

    void checkUpdates();
    const updateTimer = setInterval(
      () => void checkUpdates(),
      6 * 60 * 60 * 1000,
    );
    const hook = webhook(rt);
    async function toggle() {
      if (remote) {
        remote.close();
        remote = undefined;
      } else
        remote = await listen(rpc, (code) => {
          show();
          return confirm(
            "端末の接続を許可しますか？",
            "両方の画面に " +
              code +
              " が表示されている場合だけ許可してください。全チャットの閲覧と操作が可能になります。",
          );
        });
      rt.remote = !!remote;
    }
    const rpc: Rpc = async (method, b, a, client) => {
      try {
        if (typeof b !== "string" || !s.bots().includes(b)) throw Error();
        if (method === "load")
          return {
            ...(await rt.load(b, a === true)),
            ...(!client
              ? {
                  updateStatus: app.getVersion() + " · " + status,
                  address: remote?.host,
                  login: app.getLoginItemSettings().openAtLogin,
                }
              : {}),
          };
        if (method !== "act" || !a || typeof a.kind !== "string") throw Error();
        if (
          client &&
          ![
            "chat",
            "dispatch",
            "answer",
            "stop",
            "push",
            "savePrompt",
            "createAgent",
            "bindTab",
            "createTab",
          ].includes(a.kind)
        )
          throw Error();
        if (a.kind === "createAgent") return rt.createAgent(a.text);
        if (a.kind === "createTab" || a.kind === "bindTab") {
          try {
            await rt.bind(b, a);
            return "";
          } catch {
            return a.kind === "createTab"
              ? "作成を確認できません。タブ一覧で重複を確認し、ホストのフォルダとタブ名を確認してください。"
              : "割り当てを変更できません。作業中か、別の担当が使用中です。一覧を更新してください。";
          }
        }
        if (a.kind === "savePrompt")
          return rt.savePrompt(b, a.text, a.version, "user");
        if (client && a.kind === "push") {
          register(a.text);
          return "";
        }
        if (a.kind === "saveKey") {
          if (rt.active.size) return "推論が終わってから保存してください";
          if (
            key() &&
            !(await confirm(
              "Gemini API キーを変更しますか？",
              "この Mac の保存済みキーを上書きし、有料 API を無効にします。",
            ))
          )
            return "変更を取り消しました";
          if (rt.active.size) return "推論が終わってから保存してください";
          try {
            saveKey(a.text ?? "");
          } catch {
            return "保存できません。キーの形式と書き込み権限を確認してください";
          }
          rt.enabled = false;
          s.set("paid", "0");
          return "";
        }
        if (a.kind === "update") {
          await checkUpdates();
          return "";
        }
        if (a.kind === "remote") {
          try {
            await toggle();
          } catch {
            return "接続を受け付けられません。Tailscale が起動し、接続済みか確認してください";
          }
          return "";
        }
        if (a.kind === "login") {
          app.setLoginItemSettings({
            openAtLogin: !app.getLoginItemSettings().openAtLogin,
          });
          return "";
        }
        if (a.kind === "hook") {
          if (!hook.listening) throw Error();
          const { owner } = await rt.deck.owned(b);
          if (!owner) throw Error();
          await rt.deck.call("add_webhook", { owner, url });
          s.add(b, "完了と質問の通知を登録しました");
          return "";
        }
        if (a.kind === "disable") {
          rt.enabled = false;
          s.set("paid", "0");
          return "";
        }
        if (
          ["chat", "answer", "enable"].includes(a.kind) &&
          !rt.enabled &&
          (a.kind !== "answer" ||
            s.one("SELECT kind FROM cards WHERE id=?", a.id)?.kind === "chat")
        ) {
          if (client || !key()) return "ホストで Gemini を有効にしてください";
          if (
            !(await confirm(
              "有料 Gemini API を有効にしますか？",
              "チャット履歴、共通指示、担当一覧、ツール結果を Google に送信します。再起動後も定時処理を実行します。全体の上限は日額3ドル、月額70ドルです。",
            ))
          )
            return "有効化を取り消しました";
          rt.enabled = true;
          s.set("paid", "1");
        }
        if (a.kind === "enable") {
          for (const target of s.bots()) rt.drain(target);
          return "";
        }
        if (a.kind === "dispatch" && !safe(a.text))
          return "機密情報や危険な操作を含むため送れません";
        await rt.act(b, a);
        return "";
      } catch (e) {
        if (method === "load") throw Error("取得失敗");
        if (e instanceof DeckError) return e.message;
        return "操作できません。担当・接続・実行状態を確認してください。";
      }
    };
    ipcMain.handle("rpc", (e, m, b, a) => {
      if (![...windows].some((w) => e.senderFrame === w.webContents.mainFrame))
        throw Error();
      return rpc(m, b, a, false);
    });
    rt.schedule();
    for (const b of s.bots()) rt.drain(b);
    const poll = setInterval(() => {
      for (const row of s.rows("SELECT bot FROM jobs WHERE seq IS NOT NULL"))
        void rt.poll(row.bot).catch(() => {});
    }, 5000);
    const batch = setInterval(
      () => void rt.ai.batches().catch(() => {}),
      60000,
    );
    const image = nativeImage
      .createFromPath(join(import.meta.dirname, "../renderer/icon.png"))
      .resize({ width: 18, height: 18 });
    tray = new Tray(image);
    tray.setToolTip("MornBot");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "MornBot を開く", click: show },
        { label: "終了", click: () => app.quit() },
      ]),
    );
    tray.on("click", show);
    globalShortcut.register("CommandOrControl+Shift+M", show);
    win.on("close", (e) => {
      if (!quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    app.on("before-quit", () => {
      quitting = true;
      clearInterval(updateTimer);
      clearInterval(poll);
      clearInterval(batch);
      hook.close();
      remote?.close();
      globalShortcut.unregisterAll();
    });
  });
