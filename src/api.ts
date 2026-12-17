export interface Message {
  role: "user" | "model";
  text: string;
  time: number;
}
export interface Snapshot {
  bots: string[];
  tabs: number | null;
  key: boolean;
  messages: Message[];
  month: number;
  calls: number;
}
export interface Api {
  load: (bot: string, importOwners?: boolean) => Promise<Snapshot>;
  send: (bot: string, text: string) => Promise<string>;
}
declare global {
  interface Window {
    morn: Api;
  }
}
