<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted, computed } from "vue";
import {
  ArrowUp,
  ChevronDown,
  ArrowRight,
  Search,
  RefreshCw,
  MessageSquareText,
  ChevronRight,
  Wallet,
  Plus,
  Reply,
  X,
  Settings,
  Menu,
  Square,
  ChevronLeft,
  MessageCircleQuestion,
  Paperclip,
  FilePenLine,
  PanelsTopLeft,
} from "@lucide/vue";
import { PushNotifications } from "@capacitor/push-notifications";
import { Capacitor } from "@capacitor/core";
import { Haptics } from "@capacitor/haptics";
import ChatLog from "./ChatLog.vue";
import { canReply, canUseGemini, matchesSearch } from "./chat";
import type { Snapshot, Action } from "../api";
import {
  api,
  client,
  connected,
  host,
  code,
  connect,
  mobile,
  unlock,
  locked,
  offline,
  cached,
  clientOnly,
  switchMode,
} from "./client";
const state = ref<Snapshot>(),
  bot = ref("MornBot"),
  query = ref(""),
  draft = ref(""),
  error = ref(""),
  busy = ref(false),
  log = ref<InstanceType<typeof ChatLog>>(),
  editor = ref<HTMLTextAreaElement>(),
  replyId = ref<number>();
const page = ref("chat"),
  mode = ref("default"),
  fresh = ref(false),
  apiKey = ref(""),
  photo = ref(""),
  file = ref<HTMLInputElement>();
const narrowScreen = matchMedia("(max-width: 760px)");
const narrow = ref(narrowScreen.matches);
const drawer = ref<HTMLDialogElement>();
function resizeMenu() {
  narrow.value = narrowScreen.matches;
}
narrowScreen.addEventListener("change", resizeMenu);
onUnmounted(() => narrowScreen.removeEventListener("change", resizeMenu));

function navigate(to: string) {
  if (narrow.value) drawer.value?.close();
  page.value = to;
}
const agentDialog = ref<HTMLDialogElement>();
const agentName = ref("");
async function createAgent() {
  const name = agentName.value.trim();
  if (!name || busy.value) return;
  await act({ kind: "createAgent", text: name });
  if (error.value) return;
  agentDialog.value?.close();
  query.value = "";
  open(name);
}
const tabDialog = ref<HTMLDialogElement>();
const tabMode = ref("none"),
  tabId = ref(""),
  tabVersion = ref(""),
  tabName = ref(""),
  cwd = ref(""),
  runner = ref("codex");
const listing = ref(false);
const tabStates: Record<string, string> = {
  idle: "待機中",
  done: "完了",
  working: "作業中",
  starting: "起動中",
  waiting: "回答待ち",
  blocked: "確認待ち",
  auth_required: "ログイン待ち",
};
const tabModes = [
  { value: "existing", label: "既存タブ" },
  { value: "new", label: "新規作成" },
  { value: "none", label: "割り当てなし" },
];
const tabChanged = computed(
  () => tabMode.value !== "existing" || tabId.value !== tabVersion.value,
);
async function editTab() {
  error.value = "";
  tabVersion.value = tabId.value = state.value?.binding?.tab ?? "";
  tabMode.value = "existing";
  tabName.value = /^\d+$/.test(bot.value)
    ? ("Tab-" + bot.value).slice(0, 32)
    : bot.value.slice(0, 32);
  cwd.value = "";
  tabDialog.value?.showModal();
  await refreshTabs();
  await nextTick();
  tabDialog.value
    ?.querySelector(".tabList input:checked")
    ?.scrollIntoView({ block: "nearest" });
}
async function refreshTabs() {
  listing.value = true;
  try {
    await load(bot.value, true);
  } finally {
    listing.value = false;
  }
}
async function assignTab() {
  if (busy.value || offline.value) return;
  const version = tabVersion.value;
  await act(
    tabMode.value === "new"
      ? {
          kind: "createTab",
          version,
          text: tabName.value,
          cwd: cwd.value,
          agent: runner.value,
        }
      : {
          kind: "bindTab",
          version,
          tab: tabMode.value === "none" ? "" : tabId.value,
        },
  );
  if (!error.value) {
    mode.value = "default";
    fresh.value = false;
    tabDialog.value?.close();
  }
}
const promptDialog = ref<HTMLDialogElement>();
const promptText = ref("");
const promptVersion = ref("");
const promptError = ref("");
function editPrompt() {
  const current = state.value?.agentPrompt;
  if (!current) return;
  promptText.value = current.text;
  promptVersion.value = current.version;
  promptError.value = "";
  if (!promptDialog.value?.open) promptDialog.value?.showModal();
}
async function savePrompt() {
  if (busy.value || offline.value) return;
  await act({
    kind: "savePrompt",
    text: promptText.value,
    version: promptVersion.value,
  });
  promptError.value = error.value;
  if (!promptError.value) promptDialog.value?.close();
}
const pending = computed(
  () => state.value?.cards.filter((c) => !c.answer) ?? [],
);
const visible = computed(
  () => state.value?.bots.filter((b) => matchesSearch(b, query.value)) ?? [],
);
const drafts = new Map<string, { text: string; reply?: number }>();
const replying = computed(() =>
  pending.value.find((c) => c.id === replyId.value),
);
const direct = computed(() =>
  replying.value ? replying.value.kind === "choice" : mode.value === "deck",
);
const needsSetup = computed(
  () =>
    state.value &&
    !direct.value &&
    !canUseGemini(state.value, client.value, replying.value?.kind),
);
const placeholder = computed(() =>
  replying.value
    ? "回答を入力"
    : direct.value
      ? "担当タブへの依頼を入力"
      : "メッセージを入力",
);
const canSend = computed(() => {
  const s = state.value;
  if (!s || busy.value || offline.value || !draft.value.trim() || s.paused)
    return false;
  if (replyId.value && (!replying.value || !canReply(replying.value)))
    return false;
  if (replying.value?.kind === "choice") return true;
  if (!replyId.value && mode.value === "deck") return s.connected && !s.running;
  return !needsSetup.value && !s.thinking;
});
function reply(id?: number) {
  replyId.value = id;
  nextTick(() => editor.value?.focus());
}
let lastJump: number | undefined;
function jumpToQuestion(id?: number) {
  const cards = pending.value;
  const next = id
    ? cards.find((c) => c.id === id)
    : (cards[cards.findIndex((c) => c.id === lastJump) + 1] ?? cards[0]);
  if (!next) return;
  lastJump = next.id;
  document
    .getElementById("question-" + next.id)
    ?.scrollIntoView({ block: "center" });
}

let generation = 0;
async function load(name = bot.value, listTabs = false) {
  if (!connected.value || locked.value) return;
  const id = ++generation;
  try {
    const result = await api.load(name, listTabs || !!tabDialog.value?.open);
    if (id !== generation) return;
    const switching = name !== bot.value;
    const previous = switching ? undefined : pending.value[0]?.id;
    if (switching) {
      drafts.set(bot.value, { text: draft.value, reply: replyId.value });
      const saved = drafts.get(name);
      draft.value = saved?.text ?? "";
      replyId.value = saved?.reply;
      error.value = "";
      bot.value = name;
      photo.value = "";
      fresh.value = false;
      mode.value = "default";
    }
    if (
      !result.connected ||
      state.value?.binding?.tab !== result.binding?.tab
    ) {
      if (mode.value === "deck") mode.value = "default";
      fresh.value = false;
    }
    state.value = result;
    if (!draft.value && !photo.value) {
      if (!replying.value) replyId.value = undefined;
      const latest = pending.value[0];
      if (
        latest &&
        latest.id !== previous &&
        canReply(latest) &&
        (latest.kind === "choice" ||
          (latest.kind === "chat" && mode.value === "default"))
      )
        replyId.value = latest.id;
    }
  } catch {
    error.value = "接続を確認してください";
  }
}
function changeHost() {
  generation++;
  state.value = undefined;
  bot.value = "MornBot";
  page.value = "chat";
  drafts.clear();
  draft.value = photo.value = apiKey.value = error.value = query.value = "";
  replyId.value = undefined;
  mode.value = "default";
  fresh.value = false;
  switchMode();
}
function storeKey() {
  if (!apiKey.value.trim() || busy.value) return;
  const text = apiKey.value.trim();
  apiKey.value = "";
  void act({ kind: "saveKey", text });
}
function open(b: string) {
  navigate("chat");
  if (b === bot.value) log.value?.bottom();
  void load(b);
}
async function act(a: Action, clear = false) {
  if (busy.value || offline.value) return;
  busy.value = true;
  error.value = "";
  try {
    error.value = await api.act(bot.value, a);
    if (!error.value) {
      if (clear) {
        draft.value = "";
        replyId.value = undefined;
        photo.value = "";
        fresh.value = false;
      }

      if (mobile) void Haptics.selectionChanged();
    }
    await load();
    if (!error.value && (clear || a.kind === "answer"))
      await nextTick(() => log.value?.bottom());
  } catch {
    error.value = "接続を確認してください";
  } finally {
    busy.value = false;
  }
}
function send(event: Event) {
  if ((event instanceof KeyboardEvent && event.isComposing) || !canSend.value)
    return;
  if (replying.value) {
    if (photo.value) {
      error.value = "画像は回答から外し、別のメッセージで送ってください。";
      return;
    }
    void act(
      { kind: "answer", id: replying.value.id, n: -1, text: draft.value },
      true,
    );
    return;
  }
  if (photo.value && mode.value === "deck") {
    error.value = "画像は Gemini でのみ送信できます";
    return;
  }
  act(
    {
      kind: mode.value === "deck" ? "dispatch" : "chat",
      tab: state.value?.binding?.tab,
      text: draft.value,
      fresh: fresh.value,
      image: photo.value || undefined,
      mode: mode.value,
    },
    true,
  );
}
async function enablePush() {
  try {
    if ((await PushNotifications.requestPermissions()).receive !== "granted")
      throw Error();
    await PushNotifications.removeAllListeners();
    await PushNotifications.addListener("registration", (token) =>
      act({ kind: "push", text: token.value }),
    );
    await PushNotifications.addListener("registrationError", () => {
      error.value = "通知を登録できません";
    });
    await PushNotifications.register();
  } catch {
    error.value = "通知を登録できません";
  }
}
async function attach(f?: File) {
  if (!f) return;
  if (["image/png", "image/webp", "image/jpeg"].includes(f.type)) {
    if (f.size > 1100000) {
      error.value = "画像は 1.1 MB 以内にしてください";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      photo.value = String(reader.result);
    };
    reader.readAsDataURL(f);
    return;
  }
  if (f.size > 3800 || !/(text\/|json)/.test(f.type)) {
    error.value = "添付は 3.8 KB 以下のテキストに対応しています";
    return;
  }
  const text = await f.text();
  if (draft.value.length + text.length > 4000) {
    error.value = "本文と合わせて 4,000 文字以内にしてください";
    return;
  }
  draft.value += text;
}
onMounted(async () => {
  if (mobile) {
    await unlock();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) locked.value = true;
      else void unlock().then(() => load());
    });
  }
  let timer: ReturnType<typeof setTimeout>;
  api.changed(() => {
    clearTimeout(timer);
    timer = setTimeout(() => load(), 130);
  });
  await load();
});
</script>
<template>
  <div class="gate" v-if="locked">
    <button @click="unlock">ロックを解除</button>
  </div>
  <div class="gate" v-else-if="!connected">
    <img src="/morn.svg" width="72" height="72" alt="" />
    <h1>別の Mac に接続</h1>
    <p>
      両方の端末で Tailscale を起動し、相手の Mac
      の設定で接続を許可してください。
    </p>
    <label
      ><input
        aria-label="Mac の Tailscale IPv4"
        inputmode="decimal"
        spellcheck="false"
        placeholder="Mac の Tailscale IPv4"
        v-model="host"
        @keydown.enter="connect"
    /></label>
    <button class="primary" @click="connect">Mac に接続</button>
    <p v-if="code" role="status">{{ code }}</p>
    <button
      v-if="cached()"
      @click="
        offline = true;
        connected = true;
        load();
      "
    >
      保存した履歴を読む
    </button>
    <button v-if="!clientOnly" @click="changeHost">この Mac に戻る</button>
  </div>
  <div
    v-else-if="state"
    class="shell"
    @dragover.prevent
    @drop.prevent="attach($event.dataTransfer?.files[0])"
  >
    <component
      :is="narrow ? 'dialog' : 'div'"
      class="rail"
      ref="drawer"
      aria-label="メニュー"
      @click.self="narrow && drawer?.close()"
    >
      <aside>
        <h2>
          <img src="/morn.svg" alt="" width="36" height="36" />MornBot
          <button
            v-if="narrow"
            class="iconButton"
            aria-label="メニューを閉じる"
            @click="drawer?.close()"
          >
            <X :size="20" />
          </button>
        </h2>
        <label v-if="state.bots.length > 1" class="search">
          <Search :size="17" />
          <input
            v-model="query"
            type="search"
            aria-label="エージェントを検索"
            placeholder="エージェントを検索"
          />
        </label>
        <div class="navHeading">
          <h4>
            チャット <span>{{ visible.length }}</span>
          </h4>
          <button
            v-if="!offline && state.agentPrompt"
            aria-label="エージェントを追加"
            title="エージェントを追加"
            :disabled="busy"
            @click="
              agentName = '';
              error = '';
              agentDialog?.showModal();
            "
          >
            <Plus :size="16" />追加
          </button>
        </div>
        <nav aria-label="チャット">
          <button
            v-for="b in visible"
            :key="b"
            :disabled="busy"
            :title="b"
            :aria-current="page === 'chat' && bot === b ? 'page' : undefined"
            @click="open(b)"
          >
            <MessageSquareText :size="17" />
            <span>{{ b }}</span>
            <MessageCircleQuestion
              v-if="state.pending.includes(b)"
              role="img"
              aria-label="未回答あり"
              :size="17"
            />
          </button>
          <small v-if="!visible.length" role="status"
            >該当するエージェントはありません</small
          >
        </nav>
        <button
          :aria-current="page === 'settings' ? 'page' : undefined"
          @click="navigate('settings')"
        >
          <Settings :size="18" />設定
        </button>
        <button
          class="usage"
          :aria-current="page === 'usage' ? 'page' : undefined"
          aria-label="今月の利用額"
          @click="navigate('usage')"
        >
          <span
            ><Wallet :size="16" />今月の利用額<ChevronRight :size="16"
          /></span>
          <span
            ><strong>${{ (state.month / 1e6).toFixed(4) }}</strong> / $70</span
          >
          <progress :value="state.month" max="70000000" />
          <small>{{ state.calls.toLocaleString("ja-JP") }} 回の呼び出し</small>
        </button>
      </aside>
    </component>
    <main>
      <header>
        <button
          v-if="narrow"
          class="iconButton"
          aria-label="メニューを開く"
          @click="drawer?.showModal()"
        >
          <Menu :size="21" />
        </button>
        <button
          v-if="page !== 'chat'"
          class="iconButton"
          aria-label="チャットに戻る"
          title="チャットに戻る"
          @click="page = 'chat'"
        >
          <ChevronLeft :size="20" />
        </button>
        <div class="identity">
          <b v-if="page === 'chat'" :title="bot">{{ bot }}</b>
          <h2 v-else>{{ page === "usage" ? "利用額" : "設定" }}</h2>
          <div class="status" role="status">
            {{
              offline
                ? "オフライン"
                : state.paused
                  ? "推論停止中"
                  : state.unconfirmed
                    ? "受付未確認"
                    : state.running
                      ? narrow && state.binding
                        ? "作業中 · " + state.binding.name
                        : "作業中"
                      : state.thinking
                        ? "返信中…"
                        : ""
            }}
          </div>
        </div>
        <button
          class="tabButton"
          :disabled="busy || state.running"
          v-if="
            page === 'chat' &&
            !offline &&
            state.agentPrompt &&
            !(narrow && state.running)
          "
          @click="editTab"
          aria-label="mdeck タブの割り当て"
          :title="
            state.binding
              ? state.binding.name + (state.connected ? '' : '（未接続）')
              : 'mdeck タブの割り当て'
          "
        >
          <PanelsTopLeft :size="17" /><span>{{
            state.binding
              ? state.connected
                ? state.binding.name
                : "未接続 · " + state.binding.name
              : "タブを割り当て"
          }}</span
          ><ChevronDown :size="15" />
        </button>
        <button
          v-if="state.running && !state.unconfirmed && !offline"
          class="stop"
          aria-label="停止"
          :disabled="busy"
          @click="act({ kind: 'stop' })"
        >
          <Square :size="15" /><span>停止</span>
        </button>
        <button
          v-if="page === 'chat' && state.agentPrompt && !offline"
          class="promptButton"
          :disabled="busy"
          title="このエージェントのプロンプト"
          aria-label="プロンプト"
          @click="editPrompt"
        >
          <FilePenLine :size="17" /><span>プロンプト</span>
        </button>
        <button
          v-if="!offline"
          class="iconButton"
          title="更新"
          aria-label="更新"
          :disabled="busy"
          @click="load()"
        >
          <RefreshCw :size="16" />
        </button>
      </header>
      <dialog
        ref="agentDialog"
        aria-labelledby="addTitle"
        class="promptDialog"
        @cancel="busy && $event.preventDefault()"
      >
        <form @submit.prevent="createAgent">
          <h2 id="addTitle">エージェントを追加</h2>
          <p>
            タブなしで会話を始められます。プロンプトや mdeck
            のタブは後から設定できます。
          </p>
          <label
            >名前<input
              autofocus
              v-model="agentName"
              required
              maxlength="64"
              placeholder="例　企画相談"
          /></label>
          <div role="alert" v-if="error">{{ error }}</div>
          <div class="row actions">
            <button
              class="cancel"
              type="button"
              :disabled="busy"
              @click="agentDialog?.close()"
            >
              キャンセル
            </button>
            <button class="primary" :disabled="busy || !agentName.trim()">
              追加
            </button>
          </div>
        </form>
      </dialog>
      <dialog
        ref="tabDialog"
        aria-labelledby="tabTitle"
        class="promptDialog"
        @cancel="busy && $event.preventDefault()"
      >
        <form @submit.prevent="assignTab">
          <h2 id="tabTitle">
            <PanelsTopLeft :size="21" />mdeck タブの割り当て
          </h2>
          <p>{{ bot }} の依頼先を選択します。変更しても会話履歴は残ります。</p>
          <div class="segments" role="radiogroup" aria-label="割り当て">
            <label v-for="item in tabModes" :key="item.value">
              <input
                type="radio"
                name="tabMode"
                :value="item.value"
                v-model="tabMode"
                :disabled="busy"
              />
              {{ item.label }}
            </label>
          </div>
          <template v-if="tabMode === 'existing'">
            <div class="tabListTitle">
              <strong>タブ一覧</strong>
              <button
                type="button"
                @click="refreshTabs"
                :disabled="listing || busy"
              >
                <RefreshCw :size="15" />{{
                  listing ? "読み込み中…" : "一覧を更新"
                }}
              </button>
            </div>
            <div
              v-if="state.availableTabs?.length"
              class="tabList"
              role="radiogroup"
              aria-label="既存タブ"
              :aria-busy="listing"
            >
              <label v-for="t in state.availableTabs" :key="t.id">
                <input
                  type="radio"
                  name="tab"
                  v-model="tabId"
                  :value="t.id"
                  :disabled="busy || listing"
                />
                <span
                  ><strong>{{ t.name }}</strong>
                  <small
                    >{{
                      t.agent === "claude"
                        ? "Claude Code"
                        : t.agent === "codex"
                          ? "Codex"
                          : t.agent
                    }}{{ t.id === tabVersion ? " · 割り当て中" : "" }}</small
                  ></span
                >
                <small class="tabState">{{
                  tabStates[t.state] ?? "状態不明"
                }}</small>
              </label>
            </div>
            <p v-else-if="!listing" role="status">
              {{
                state.availableTabs
                  ? "割り当て可能なタブがありません。"
                  : "ホストで mdeck を起動してください。"
              }}
            </p>
          </template>
          <p v-else-if="tabMode === 'none'">
            {{
              state.binding
                ? "「" +
                  state.binding.name +
                  "」を閉じずに割り当てを解除します。"
                : "現在、タブは割り当てられていません。"
            }}
          </p>
          <template v-if="tabMode === 'new'">
            <label
              >タブ名<input required maxlength="32" v-model="tabName"
            /></label>
            <label
              >実行環境<select v-model="runner">
                <option value="codex">Codex</option>
                <option value="claude">Claude Code</option>
              </select></label
            >
            <label
              >作業フォルダ<input
                v-model="cwd"
                placeholder="~/git/プロジェクト名"
            /></label>
            <small
              >ホストの Mac
              にあるフォルダを指定してください。空欄ならホームで起動します。新規タブの自動承認はオンです。</small
            >
          </template>
          <p
            class="warning"
            v-if="
              state.binding &&
              tabChanged &&
              pending.some(
                (c) =>
                  c.kind === 'dispatch' ||
                  (c.kind === 'operation' && c.prompt.startsWith('mdeck_')),
              )
            "
          >
            変更すると、承認待ちのタブ依頼は取り消されます。
          </p>
          <div role="alert" v-if="error">{{ error }}</div>
          <div class="row actions">
            <button
              type="button"
              class="cancel"
              :disabled="busy"
              @click="tabDialog?.close()"
            >
              キャンセル
            </button>
            <button
              class="primary"
              :disabled="
                busy ||
                state.running ||
                (tabMode === 'existing'
                  ? listing ||
                    !tabId ||
                    tabId === tabVersion ||
                    !state.availableTabs?.some((t) => t.id === tabId)
                  : tabMode === 'none'
                    ? !tabVersion
                    : !tabName.trim())
              "
            >
              {{
                tabMode === "new"
                  ? "作成して割り当て"
                  : tabMode === "none"
                    ? "割り当てを解除"
                    : "割り当てる"
              }}
            </button>
          </div>
        </form>
      </dialog>
      <dialog
        class="promptDialog"
        ref="promptDialog"
        v-if="state.agentPrompt"
        aria-labelledby="promptTitle"
        @drop.stop
        @cancel="busy && $event.preventDefault()"
      >
        <h2 id="promptTitle">{{ bot }} のプロンプト</h2>
        <p>
          このエージェントの役割や話し方を指定します。次の会話から反映されます。
        </p>
        <div class="promptMeta">
          <small>{{
            state.agentPrompt.source === "agent"
              ? "エージェントが編集"
              : state.agentPrompt.source === "user"
                ? "ユーザーが編集"
                : "初期設定"
          }}</small>
          <small>{{ promptText.length }} / 2000</small>
        </div>
        <textarea
          aria-label="個別プロンプト"
          v-model="promptText"
          :disabled="busy"
          maxlength="2000"
          autofocus
          placeholder="例　ゲーム開発の相談役。普段は気軽に話して、実装の相談では結論から答えてください。"
        ></textarea>
        <small
          >「この話し方をプロンプトに保存して」と本人に頼むこともできます。</small
        >
        <div role="alert" v-if="promptVersion !== state.agentPrompt.version">
          別の変更が保存されました。<button @click="editPrompt">
            編集中の内容を破棄して最新版を読む
          </button>
        </div>
        <div role="alert" v-else-if="promptError">{{ promptError }}</div>
        <div class="row actions">
          <button
            v-if="state.agentPrompt.previous !== undefined"
            :disabled="busy"
            @click="promptText = state.agentPrompt.previous"
          >
            前の内容を読み込む
          </button>
          <button
            class="cancel"
            :disabled="busy"
            @click="promptDialog?.close()"
          >
            キャンセル
          </button>
          <button
            class="primary"
            :disabled="
              busy ||
              promptText === state.agentPrompt.text ||
              promptVersion !== state.agentPrompt.version ||
              promptText.length > 2000
            "
            @click="savePrompt"
          >
            保存
          </button>
        </div>
      </dialog>
      <div v-if="error" role="alert">{{ error }}</div>
      <section v-if="page === 'settings'" class="panel">
        <div v-if="client" class="row">
          <button v-if="Capacitor.getPlatform() === 'ios'" @click="enablePush">
            通知を登録
          </button>
          <button :disabled="busy" @click="changeHost">切断</button>
        </div>
        <template v-else>
          <h3>Gemini API</h3>
          <p>
            {{ state.key ? "キー保存済み" : "キー未設定" }} ·
            {{ state.enabled ? "有効" : "無効" }} · {{ state.model }}
          </p>
          <form class="row key" @submit.prevent="storeKey">
            <label
              ><input
                v-model="apiKey"
                type="password"
                aria-label="Gemini API キー"
                autocomplete="off"
                spellcheck="false"
                :placeholder="
                  state.key
                    ? '変更する場合は新しいキーを入力'
                    : 'Gemini API キーを入力'
                "
            /></label>
            <button :disabled="busy || !apiKey.trim()">キーを保存</button>
          </form>
          <small
            >キーはこの Mac に保存します。保存後に有料 API
            を有効にしてください。</small
          >
          <div class="row">
            <button v-if="state.paused" @click="act({ kind: 'resume' })">
              推論を再開
            </button>
            <button
              :disabled="busy || !state.key"
              @click="act({ kind: state.enabled ? 'disable' : 'enable' })"
            >
              {{ state.enabled ? "有料 API を無効化" : "有料 API を有効化" }}
            </button>
          </div>
          <h3>アプリ</h3>
          <small role="status"
            >{{ state.updateStatus }}（起動時と6時間ごとに確認）</small
          >
          <div class="row">
            <button @click="act({ kind: 'login' })">
              ログイン時の自動起動を{{ state.login ? "解除" : "有効化" }}
            </button>
            <button @click="act({ kind: 'reload' })">bot 定義を再読込</button>
            <button :disabled="busy" @click="act({ kind: 'update' })">
              更新を確認
            </button>
          </div>
          <h3>端末間の接続</h3>
          <p>
            別の Mac や iPhone からこの Mac の bot を操作できます。両方の端末で
            Tailscale を起動してください。
          </p>
          <p v-if="state.address">接続先　{{ state.address }}</p>
          <div class="row">
            <button :disabled="busy" @click="act({ kind: 'remote' })">
              {{
                state.remote
                  ? "他の端末との接続を終了"
                  : "他の端末からの接続を許可"
              }}
            </button>
            <button :disabled="busy" @click="changeHost">
              別の Mac に接続
            </button>
          </div>
        </template>
      </section>
      <section v-else-if="page === 'usage'" class="panel">
        <p>概算・予約分を含む　日額上限 $3 ／ 月額上限 $70</p>
        <div class="tableWrap">
          <table>
            <thead>
              <tr>
                <th>担当 / モデル</th>
                <th>今日</th>
                <th>今月</th>
                <th>月間トークン</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in state.usage" :key="u.bot + u.model">
                <td>
                  {{ u.bot }}<br /><small>{{ u.model }}</small>
                </td>
                <td>${{ (u.day / 1e6).toFixed(4) }}</td>
                <td>${{ (u.month / 1e6).toFixed(4) }}</td>
                <td>{{ u.tokens }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!state.calls">今月の利用はありません</p>
      </section>
      <template v-else>
        <ChatLog
          ref="log"
          :key="bot"
          :bot="bot"
          :state="state"
          :busy="busy"
          :offline="offline"
          :replying="replyId"
          @choose="(id, n) => act({ kind: 'answer', id, n })"
          @reply="reply"
          @pick-tab="editTab"
          @settings="page = 'settings'"
          @release="(version) => act({ kind: 'release', version })"
          @suggest="
            (s) => {
              draft = s + '\n' + draft;
              editor?.focus();
            }
          "
        />
        <form v-if="!offline" class="composer" @submit.prevent="send">
          <div v-if="state.paused" class="sendNotice">
            <span>{{
              client ? "ホストで推論を再開してください" : "推論を停止しています"
            }}</span>
            <button
              v-if="!client"
              type="button"
              :disabled="busy"
              @click="act({ kind: 'resume' })"
            >
              再開
            </button>
          </div>
          <div
            v-else-if="
              needsSetup &&
              (state.messages.length || state.connected || replyId || draft)
            "
            class="sendNotice"
          >
            <span>{{
              client
                ? "ホストで Gemini を有効にしてください"
                : state.key
                  ? "変更の相談には Gemini の有効化が必要です"
                  : "Gemini のキーが未設定です"
            }}</span>
            <button
              v-if="!replyId && state.connected"
              type="button"
              :disabled="busy"
              @click="mode = 'deck'"
            >
              mdeck へ直接依頼 <ArrowRight :size="15" />
            </button>
            <button
              v-else-if="!client"
              type="button"
              @click="page = 'settings'"
            >
              設定を開く
            </button>
          </div>
          <div class="editor">
            <div class="preview row" v-if="photo">
              <img :src="photo" alt="添付画像" />
              <small>画像も Google に送信します</small>
              <button type="button" aria-label="画像を外す" @click="photo = ''">
                <X :size="16" />
              </button>
            </div>
            <textarea
              ref="editor"
              v-model="draft"
              :disabled="busy"
              maxlength="4000"
              rows="1"
              :placeholder="placeholder"
              :aria-label="placeholder"
              @keydown.meta.enter.prevent="send"
              @keydown.ctrl.enter.prevent="send"
            ></textarea>
            <div class="composeTools">
              <div v-if="replyId" class="replying">
                <button
                  type="button"
                  :disabled="!replying"
                  @click="jumpToQuestion(replyId)"
                  :title="replying?.prompt"
                >
                  <Reply :size="16" />
                  <span>{{
                    replying
                      ? (direct ? "mdeck に回答" : "返信") +
                        " · " +
                        replying.prompt
                      : "受付は終了しました"
                  }}</span>
                </button>
                <button
                  type="button"
                  aria-label="返信をやめる"
                  @click="reply()"
                >
                  <X :size="16" />
                </button>
              </div>
              <template v-else>
                <button
                  aria-label="添付"
                  class="attach"
                  type="button"
                  title="画像またはテキストを添付"
                  :disabled="busy"
                  @click="file?.click()"
                >
                  <Paperclip :size="19" />
                </button>
                <input
                  hidden
                  type="file"
                  ref="file"
                  @change="
                    attach(file?.files?.[0]);
                    if (file) file.value = '';
                  "
                />
                <label class="target">
                  <select v-model="mode" aria-label="送信先" :disabled="busy">
                    <option value="default">
                      {{
                        state.model === "gemini-3.5-flash-lite"
                          ? "3.5 Flash Lite"
                          : state.model === "gemini-4-hydrogen"
                            ? "4 Hydrogen"
                            : state.model
                      }}
                    </option>
                    <option
                      v-if="state.model !== 'gemini-4-hydrogen'"
                      value="pro"
                    >
                      4 Hydrogen
                    </option>
                    <option value="flex">Flex</option>
                    <option value="batch">Batch</option>
                    <option v-if="state.connected" value="deck">
                      mdeck へ直接依頼
                    </option>
                  </select>
                  <ChevronDown :size="15" />
                </label>
                <label class="fresh" v-if="mode === 'deck'">
                  <input
                    type="checkbox"
                    v-model="fresh"
                    :disabled="busy"
                  />別件として初期化
                </label>
              </template>
              <button
                v-if="pending.length"
                type="button"
                class="pending"
                :aria-label="'未回答 ' + pending.length"
                @click="jumpToQuestion()"
              >
                <MessageCircleQuestion :size="16" /><span>未回答</span
                >{{ pending.length }}
              </button>
              <button
                type="submit"
                :aria-label="replying ? '回答を送信' : '送信'"
                :title="
                  (replying ? '回答を送信' : '送信') + '（⌘ / Ctrl + Enter）'
                "
                :disabled="!canSend"
              >
                <ArrowUp :size="22" />
              </button>
            </div>
          </div>
        </form>
      </template>
    </main>
  </div>
  <div class="gate" v-else>{{ error || "MornBot を起動中…" }}</div>
</template>
<style lang="scss" src="./style.scss"></style>
