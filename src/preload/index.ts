import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../api";
contextBridge.exposeInMainWorld("morn", {
  clientOnly: process.platform === "win32",
  load: (bot, owners) => ipcRenderer.invoke("rpc", "load", bot, owners),
  act: (bot, a) => ipcRenderer.invoke("rpc", "act", bot, a),
  changed: (fn) => {
    ipcRenderer.on("changed", () => fn());
  },
} satisfies Api);
