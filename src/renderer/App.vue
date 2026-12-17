<script setup lang="ts">
import { ref, nextTick, onMounted, computed } from "vue";
import {
  ArrowUp,
  Search,
  RefreshCw,
  MessagesSquare,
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
import { canReply } from "./chat";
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
  menu = ref(false),
  mode = ref("default"),
  fresh = ref(false),
  apiKey = ref(""),
  photo = ref(""),
  file = ref<HTMLInputElement>();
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
async function editTab() {
  error.value = "";
  tabVersion.value = tabId.value = state.value?.binding?.tab ?? "";
  tabMode.value = tabId.value ? "existing" : "none";
  tabName.value = /^\d+$/.test(bot.value)
    ? ("Tab-" + bot.value).slice(0, 32)
    : bot.value.slice(0, 32);
  cwd.value = "";
  tabDialog.value?.showModal();
  await refreshTabs();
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
const visible = computed(() =>
  state.value?.bots.filter((b) =>
    b.toLowerCase().includes(query.value.toLowerCase()),
  ),
);
const drafts = new Map<string, { text: string; reply?: number }>();
const replying = computed(() =>
  pending.value.find((c) => c.id === replyId.value),
);
const canSend = computed(() => {
  const s = state.value;
  if (!s || busy.value || offline.value || !draft.value.trim() || s.paused)
    return false;
  if (replyId.value && (!replying.value || !canReply(replying.value)))
    return false;
  if (replying.value?.kind === "choice") return true;
  if (!replyId.value && mode.value === "deck") return s.connected && !s.running;
  return s.key && !s.thinking;
});
function reply(id?: number) {
  replyId.value = id;
  nextTick(() => editor.value?.focus());
}
let lastJump: number | undefined;
function jumpToQuestion() {
  const cards = pending.value;
  const next = cards[cards.findIndex((c) => c.id === lastJump) + 1] ?? cards[0];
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
  menu.value = false;
  page.value = "chat";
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
  } catch {
    error.value = "接続を確認してください";
  } finally {
    busy.value = false;
  }
}
function send() {
  if (!canSend.value) return;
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
    <img :src="'./icon.png'" width="76" />
    <h1>別の Mac に接続</h1>
    <p>
      両方の端末で Tailscale を起動し、相手の Mac
      の設定で接続を許可してください。
    </p>
    <label
      ><input
        placeholder="Mac の Tailscale IPv4"
        v-model="host"
        @keydown.enter="connect"
    /></label>
    <button class="primary" @click="connect">Mac に接続</button>
    <p>{{ code }}</p>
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
    <aside :class="{ shown: menu }">
      <h2>
        <img :src="'./icon.png'" width="30" /> MornBot
        <button class="compact" @click="menu = false"><ChevronLeft /></button>
      </h2>
      <label
        ><Search :size="17" /><input
          v-model="query"
          placeholder="エージェントを検索"
      /></label>
      <h4>
        チャット <span>{{ state.bots.length }}</span>
      </h4>
      <nav>
        <button
          v-for="b in visible"
          :key="b"
          :disabled="busy"
          :class="{ active: bot === b }"
          @click="open(b)"
        >
          <MessagesSquare :size="17" /><span>{{ b }}</span
          ><i v-if="state.pending.includes(b)">?</i>
        </button>
        <small v-if="!visible?.length">該当するエージェントがありません</small>
      </nav>
      <button
        v-if="!offline && state.agentPrompt"
        :disabled="busy"
        @click="
          agentName = '';
          error = '';
          agentDialog?.showModal();
        "
      >
        <Plus :size="17" />エージェントを追加
      </button>
      <button
        @click="
          page = 'settings';
          menu = false;
        "
      >
        <Settings :size="17" />設定
      </button>
      <footer
        @click="
          page = 'usage';
          menu = false;
        "
      >
        <button><Wallet :size="16" />今月の利用額</button
        ><strong>${{ (state.month / 1e6).toFixed(4) }}</strong> / $70
        <progress :value="state.month" max="70000000" />{{ state.calls }}
        回の呼び出し
      </footer>
    </aside>
    <main>
      <header>
        <button class="compact" @click="menu = true"><Menu /></button
        ><button v-if="page !== 'chat'" @click="page = 'chat'">
          <ChevronLeft :size="18" />戻る</button
        ><b>{{ bot }}</b>
        <div class="status">
          {{
            offline
              ? "オフライン"
              : state.paused
                ? "推論停止中"
                : state.running
                  ? "作業中"
                  : state.thinking
                    ? "返信中…"
                    : ""
          }}
        </div>
        <button
          class="promptButton tabButton"
          :disabled="busy || state.running"
          v-if="!offline && state.agentPrompt"
          @click="editTab"
          aria-label="mdeck タブの割り当て"
          title="mdeck タブの割り当て"
        >
          <PanelsTopLeft :size="17" /><span>{{
            state.binding
              ? state.connected
                ? state.binding.name
                : state.binding.name + "（未接続）"
              : "タブを割り当て"
          }}</span>
        </button>
        <button
          v-if="state.running"
          :disabled="busy"
          @click="act({ kind: 'stop' })"
        >
          <Square :size="15" />停止
        </button>
        <button
          v-if="state.agentPrompt && !offline"
          class="promptButton"
          :disabled="busy"
          title="このエージェントのプロンプト"
          aria-label="プロンプト"
          @click="editPrompt"
        >
          <FilePenLine :size="17" /><span>プロンプト</span>
        </button>
        <button v-if="!offline" title="更新" :disabled="busy" @click="load()">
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
          <div class="row">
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
          <h2 id="tabTitle">{{ bot }} の mdeck タブ</h2>
          <p>
            作業を依頼するときに使うタブを1つ選べます。変更しても前のタブと会話履歴は残ります。
          </p>
          <label
            >割り当て<select v-model="tabMode" aria-label="割り当て">
              <option value="none">割り当てなし</option>
              <option value="existing">既存タブを選ぶ</option>
              <option value="new">新規タブを作る</option>
            </select></label
          >
          <template v-if="tabMode === 'existing'">
            <label
              >タブ<select v-model="tabId" aria-label="既存タブ" required>
                <option disabled value="">タブを選択</option>
                <option
                  v-for="t in state.availableTabs"
                  :key="t.id"
                  :value="t.id"
                >
                  {{ t.name }} · {{ t.agent }} · {{ t.state }}
                </option>
              </select></label
            >
            <div class="row">
              <button
                type="button"
                @click="refreshTabs"
                :disabled="listing || busy"
              >
                一覧を更新
              </button>
              <small v-if="listing">読み込み中…</small>
              <small v-else-if="!state.availableTabs"
                >ホストで mdeck を起動してください</small
              >
              <small v-else-if="!state.availableTabs.length"
                >割り当て可能なタブがありません</small
              >
            </div>
          </template>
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
          <p v-if="state.binding">
            割り当ての変更で、承認待ちのタブ依頼は取り消されます。
          </p>
          <div role="alert" v-if="error">{{ error }}</div>
          <div class="row">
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
                  ? !tabId ||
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
          >「今後はこう話して。自分のプロンプトに保存して」と頼むと、本人も編集できます。</small
        >
        <div role="alert" v-if="promptVersion !== state.agentPrompt.version">
          別の変更が保存されました。<button @click="editPrompt">
            編集中の内容を破棄して最新版を読む
          </button>
        </div>
        <div role="alert" v-else-if="promptError">{{ promptError }}</div>
        <div class="row">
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
        <h2>設定</h2>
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
        <h2>利用額</h2>
        <p>概算・予約分を含む　日額上限 $3 ／ 月額上限 $70</p>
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
          @suggest="
            (s) => {
              draft = s + '\n' + draft;
              editor?.focus();
            }
          "
        />
        <form v-if="!offline" class="composer" @submit.prevent="send">
          <div class="row composeTools">
            <div class="replying" v-if="replyId">
              <Reply :size="16" />
              <span>{{
                replying
                  ? (replying.kind === "choice" ? "mdeck に回答　" : "返信　") +
                    replying.prompt
                  : "この質問の受付は終了しました"
              }}</span>
              <button type="button" aria-label="返信をやめる" @click="reply()">
                <X :size="16" />
              </button>
            </div>
            <select v-else v-model="mode" aria-label="送信先">
              <option value="default">
                {{ state.model.replace("gemini-", "") }}
              </option>
              <option value="pro">4 Hydrogen</option>
              <option value="flex">Flex</option>
              <option value="batch">Batch</option>
              <option v-if="state.connected" value="deck">
                mdeck へ直接依頼
              </option>
            </select>
            <label v-if="!replyId && mode === 'deck'"
              ><input type="checkbox" v-model="fresh" />別件として初期化</label
            >
            <button
              v-if="pending.length"
              type="button"
              class="pending"
              @click="jumpToQuestion"
            >
              <MessageCircleQuestion :size="16" />未回答 {{ pending.length }}
            </button>
          </div>
          <div class="row" v-if="photo">
            <img
              :src="photo"
              style="max-height: 90px; max-width: 140px"
            /><button type="button" @click="photo = ''">画像を外す</button
            ><small>画像も Google に送信します</small>
          </div>
          <div class="editor">
            <textarea
              ref="editor"
              v-model="draft"
              :disabled="busy"
              maxlength="4000"
              :placeholder="replying ? '回答を入力' : 'メッセージを入力'"
              :aria-label="replying ? '回答を入力' : 'メッセージを入力'"
              @keydown.meta.enter.prevent="send"
              @keydown.ctrl.enter.prevent="send"
            ></textarea>
            <div>
              <button
                class="attach"
                :disabled="!!replyId"
                type="button"
                title="画像またはテキストを添付"
                @click="file?.click()"
              >
                <Paperclip :size="17" /></button
              ><input
                hidden
                type="file"
                ref="file"
                @change="attach(file?.files?.[0])"
              /><small>{{
                busy
                  ? "処理中…"
                  : replying
                    ? "⌘ / Ctrl + Enter で回答"
                    : mode === "deck"
                      ? "担当タブへ直接送信"
                      : "⌘ / Ctrl + Enter で送信"
              }}</small
              ><button
                type="submit"
                :aria-label="replying ? '回答を送信' : '送信'"
                :disabled="!canSend"
              >
                <ArrowUp :size="21" />
              </button>
            </div>
          </div>
        </form>
      </template>
    </main>
  </div>
  <div class="gate" v-else>{{ error || "MornBot を起動中…" }}</div>
</template>
<style lang="scss">
$gap: 8px;
$panel: 16px;
$edge: 24px;
$section: 32px;
$ink: #212737;
$muted: #646c7e;
$accent: #5344c7;
$line: #e3e5ed;
* {
  box-sizing: border-box;
}
body,
input,
button,
textarea {
  font:
    14px "Noto Sans JP Variable",
    system-ui;
  color: $ink;
}
.shell {
  display: grid;
  grid-template-columns: 236px 1fr;
  height: 100vh;
}
aside,
main,
nav,
section {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}
aside {
  background: #f5f6fa;
  border-right: 1px solid $line;
  padding: $panel;
}
button,
label,
h2,
header,
footer div,
.editor div,
.status {
  display: flex;
  align-items: center;
  gap: $gap;
}
button {
  background: transparent;
  border: 0;
  border-radius: 10px;
  padding: 0 12px;
  min-height: 38px;
  cursor: pointer;
  transition: background 0.15s;
  &:hover:enabled {
    background: #e3e5ef;
  }
  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
}
button:focus-visible,
label:focus-within,
.editor:focus-within {
  outline: 2px solid $accent;
}
h2 {
  margin: $gap 0 $edge;
  font-size: 21px;
  letter-spacing: -0.7px;
}
h2 svg,
article svg {
  color: $accent;
}
label,
.editor,
article button {
  background: white;
  border: 1px solid $line;
  border-radius: 10px;
  padding: 0 12px;
}
label {
  height: 38px;
  color: $muted;
}
input,
textarea {
  border: 0;
  outline: none;
  min-width: 0;
  flex: 1;
}
h4,
small,
footer,
.status {
  font-size: 12px;
  color: $muted;
}
h4 {
  margin: $edge $gap $gap;
  span {
    float: right;
  }
}
nav,
section {
  flex: 1;
  overflow: auto;
  gap: $gap;
}
nav span,
header b {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.active {
  color: $accent;
  background: #e7e5ff;
  font-weight: 600;
}
footer {
  border-top: 1px solid $line;
  margin-top: $panel;
  padding: $edge $gap $gap;
  strong {
    display: inline-block;
    font-size: 18px;
    color: $ink;
    margin-top: $gap;
  }
}
progress {
  display: block;
  width: 100%;
  height: 6px;
  margin: $gap 0;
  accent-color: $accent;
}
header {
  border-bottom: 1px solid $line;
  padding: 0 $edge;
  min-height: 68px;
  small,
  .status {
    white-space: nowrap;
  }
}
.status {
  margin-left: auto;
}
section {
  padding: $edge;
}
article {
  text-align: center;
  margin: auto;
  overflow-wrap: anywhere;
  h1 {
    margin: $gap 0;
    font-size: 28px;
  }
  p {
    color: $muted;
    margin: $gap 0 $edge;
  }
  button {
    display: inline-flex;
    margin: 4px;
    font-size: 13px;
  }
}
.message,
form {
  width: min(100%, 800px);
  margin: 0 auto;
  padding: 0 $edge;
  overflow-wrap: anywhere;
}
.message p {
  white-space: pre-wrap;
  line-height: 1.8;
  margin: $gap 0;
}
.user {
  text-align: right;
  p {
    background: #f0efff;
    padding: $panel;
    border-radius: 14px;
    text-align: left;
    width: fit-content;
    margin-left: auto;
  }
}
form {
  padding-bottom: $section;
}
.editor {
  padding: $panel;
  border-radius: 18px;
  box-shadow: 0 4px 22px #2623540b;
  textarea {
    width: 100%;
    resize: none;
    height: 64px;
    line-height: 1.6;
  }
  div {
    justify-content: space-between;
  }
  button {
    background: $accent;
    color: white;
    border-radius: 50%;
    width: 38px;
    padding: 0;
    justify-content: center;
    &:hover:enabled {
      background: #392e90;
    }
  }
}
[role="alert"] {
  color: #ac3026;
  margin-bottom: $gap;
}
@media (max-width: 860px) {
  header small {
    display: none;
  }
}
.tabButton span {
  max-width: 14ch;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.promptDialog {
  form {
    padding: 0;
  }
  label {
    margin: $panel 0;
    gap: $panel;
    &:focus-within {
      outline: 2px solid $accent;
    }
  }
  select {
    flex: 1;
    min-width: 0;
  }
  width: min(560px, 94vw);
  padding: $edge;
  color: $ink;
  border: none;
  border-radius: $panel;
  overflow-wrap: anywhere;
  &::backdrop {
    background: rgba($ink, 0.35);
  }
  h2 {
    margin: 0;
  }
  .promptMeta {
    display: flex;
    justify-content: space-between;
  }
  textarea {
    margin: $gap 0;
    width: 100%;
    display: block;
    height: clamp(130px, 32vh, 300px);
    padding: $panel;
    line-height: 1.7;
    border: 1px solid $line;
    border-radius: $gap;
    resize: vertical;
  }
  textarea:focus-visible {
    outline: 2px solid $accent;
  }
  .row {
    margin: $panel 0 0;
  }
  .cancel {
    margin-left: auto;
  }
  .primary {
    background: $accent;
    color: white;
    &:hover:enabled {
      background: #4032a9;
    }
  }
  [role="alert"] {
    margin-top: $gap;
  }
}
header b {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (max-width: 860px) {
  .promptButton span {
    display: none;
  }
}
@media (max-width: 540px) {
  header button {
    padding: 0 $gap;
  }
  header .status {
    gap: 0;
  }
  .promptDialog {
    padding: $panel;
  }
}
.key {
  width: 100%;
  label {
    flex: 1;
    min-width: 200px;
  }
}
.key label:focus-within,
.gate label:focus-within {
  outline: 2px solid $accent;
}
.gate {
  padding: $edge;
  text-align: center;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $panel;
}
.compact {
  display: none;
}
.panel,
.row,
.gate {
  button {
    background: #f1effe;
    color: $accent;
    &:hover:enabled {
      background: #dfdbfa;
    }
  }
}
.gate .primary,
.choices .primary {
  background: $accent;
  color: white;
  &:hover:enabled {
    background: #4032a9;
  }
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $gap;
  margin: $gap 0;
}
.panel {
  padding: $section;
  align-items: flex-start;
  label {
    width: 100%;
  }
  h3 {
    margin: $panel 0 0;
  }
}
.thread {
  flex: none;
  display: flex;
  flex-direction: column;
  width: min(100%, 800px);
  min-height: 100%;
  margin: 0 auto;
  gap: $panel;
  overflow-wrap: anywhere;
}
.byline,
.replying {
  display: flex;
  align-items: center;
  gap: $gap;
}
.byline {
  font-size: 13px;
  button {
    color: $muted;
    justify-content: center;
    min-width: 40px;
    padding: 0;
  }
}
.user .byline {
  justify-content: flex-end;
}
.promptText,
.archive p {
  white-space: pre-wrap;
  line-height: 1.75;
}
.archive summary {
  cursor: pointer;
  color: $muted;
}
.question {
  background: #f8f8fc;
  padding: $panel $edge;
  border-radius: 14px;
}
.choices {
  margin: $panel 0 0;
  button {
    min-height: 44px;
    overflow-wrap: anywhere;
  }
}
.replying {
  min-width: 0;
  flex: 1;
  color: $accent;
  svg,
  button {
    flex: none;
  }
  span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
.composeTools .pending {
  margin-left: auto;
}

i {
  margin-left: auto;
  color: $accent;
}
header b {
  min-width: 40px;
}
footer {
  cursor: pointer;
}
footer button {
  padding: 0;
}
select {
  font: inherit;
  color: $accent;
  border: 0;
  background: #f5f4ff;
  border-radius: 10px;
  padding: $gap;
}
.editor .attach {
  background: #eeeafd;
  color: $accent;
  &:hover:enabled {
    background: #d9d6ee;
  }
}
.body {
  line-height: 1.65;
  text-align: left;
  pre {
    padding: $panel;
    background: #f4f5fa;
    overflow: auto;
  }
  p {
    white-space: normal;
  }
}
table {
  width: 100%;
  text-align: left;
}
td,
th {
  padding: $gap;
  border-bottom: 1px solid $line;
}
[role="alert"] {
  margin: $gap $edge;
}
.shell {
  height: 100dvh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) env(safe-area-inset-left);
}
@media (max-width: 760px) {
  .shell {
    display: flex;
  }
  main {
    flex: 1;
  }
  .compact {
    display: flex;
  }
  aside {
    display: none;
    &.shown {
      display: flex;
      position: absolute;
      inset: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
      z-index: 5;
    }
  }
  header,
  .panel,
  section,
  form {
    padding: $gap;
  }
  header {
    gap: 4px;
    min-height: 54px;
  }
  button {
    min-height: 44px;
  }
  textarea,
  input {
    font-size: 16px;
  }
  form {
    padding-bottom: $gap;
  }
  .editor {
    padding: $gap;
  }
  .editor textarea {
    height: 52px;
  }
  .message {
    padding: $gap;
  }
  .status {
    font-size: 11px;
  }
  article button {
    min-height: 44px;
  }
}
</style>
