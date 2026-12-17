export interface Message {
  id?: number;
  role: "user" | "model";
  text: string;
  time: number;
}
export interface Card {
  messageId?: number | null;
  canReply?: boolean;
  id: number;
  bot: string;
  prompt: string;
  options: string[];
  answer: string | null;
  kind: string;
}
export interface Routine {
  id: number;
  cron: string;
  prompt: string;
  paused: number;
}
export interface AgentPrompt {
  text: string;
  version: string;
  source: "user" | "agent" | "definition";
  previous?: string;
}
export interface Snapshot {
  agentPrompt?: AgentPrompt;
  binding?: { tab: string; name: string };
  availableTabs?: { id: string; name: string; agent: string; state: string }[];
  bots: string[];
  tabs: number | null;
  key: boolean;
  messages: Message[];
  month: number;
  calls: number;
  cards: Card[];
  routines: Routine[];
  usage: {
    bot: string;
    model: string;
    day: number;
    month: number;
    tokens: number;
  }[];
  running: boolean;
  unconfirmed?: string;
  thinking?: boolean;
  paused: boolean;
  connected: boolean;
  remote: boolean;
  address?: string;
  updateStatus?: string;
  enabled: boolean;
  login?: boolean;
  model: string;
  pending: string[];
}
export interface Action {
  kind: string;
  tab?: string;
  cwd?: string;
  agent?: string;
  version?: string;
  text?: string;
  id?: number;
  n?: number;
  cron?: string;
  mode?: string;
  fresh?: boolean;
  image?: string;
}
export interface Api {
  clientOnly?: boolean;
  load: (bot: string, listTabs?: boolean) => Promise<Snapshot>;
  act: (bot: string, action: Action) => Promise<string>;
  changed: (callback: () => void) => void;
}
declare global {
  interface Window {
    morn: Api;
  }
}
