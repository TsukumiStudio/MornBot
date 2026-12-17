import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../api";
contextBridge.exposeInMainWorld("morn", {
  load: (bot, owners) => ipcRenderer.invoke("load", bot, owners),
  send: (bot, text) => ipcRenderer.invoke("send", bot, text),
} satisfies Api);
