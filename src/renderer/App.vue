<script setup lang="ts">
import { ref, nextTick, onMounted, computed } from "vue";
import {
  ArrowUp,
  Search,
  RefreshCw,
  Monitor,
  MessagesSquare,
  Wallet,
  Plus,
  Orbit,
  Check,
  Copy,
} from "@lucide/vue";
import type { Snapshot } from "../api";
const state = ref<Snapshot>(),
  bot = ref("MornBot"),
  query = ref(""),
  draft = ref(""),
  error = ref(""),
  busy = ref(false),
  log = ref<HTMLElement>(),
  copied = ref(-1);
const visible = computed(() =>
  state.value?.bots.filter((b) =>
    b.toLowerCase().includes(query.value.toLowerCase()),
  ),
);
const drafts = new Map<string, string>();
let generation = 0;
async function load(name = bot.value, owners = false) {
  const id = ++generation;
  const result = await window.morn.load(name, owners);
  if (id !== generation) return;
  if (name !== bot.value) {
    drafts.set(bot.value, draft.value);
    draft.value = drafts.get(name) ?? "";
    error.value = "";
    bot.value = name;
    copied.value = -1;
  }
  state.value = result;
  await nextTick();
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
}
async function send() {
  if (busy.value || !draft.value.trim()) return;
  busy.value = true;
  error.value = "";
  try {
    error.value = await window.morn.send(bot.value, draft.value);
    if (!error.value) draft.value = "";
    await load();
  } catch {
    error.value = "接続を確認してください";
  } finally {
    busy.value = false;
  }
}
async function copy(text: string, i: number) {
  await navigator.clipboard.writeText(text);
  copied.value = i;
}
onMounted(() => load());
</script>
<template>
  <div class="shell" v-if="state">
    <aside>
      <h2><Orbit :size="28" /> MornBot</h2>
      <label
        ><Search :size="17" /><input v-model="query" placeholder="ボットを検索"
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
          @click="load(b)"
        >
          <MessagesSquare :size="17" /><span>{{ b }}</span>
        </button>
        <small v-if="!visible?.length">該当するボットがありません</small>
      </nav>
      <button :disabled="busy || state.tabs === null" @click="load(bot, true)">
        <Plus :size="17" />mdeck の担当を追加
      </button>
      <footer>
        <div><Wallet :size="16" />今月の利用額</div>
        <strong>${{ (state.month / 1e6).toFixed(4) }}</strong> / $70
        <progress :value="state.month" max="70000000" />{{
          state.calls
        }}
        回の呼び出し
      </footer>
    </aside>
    <main>
      <header>
        <b>{{ bot }}</b
        ><small>Gemini 3.5 Flash-Lite</small>
        <div class="status">
          <Monitor :size="16" />mdeck
          {{
            state.tabs === null ? "未接続" : state.tabs + " タブ · 読み取り専用"
          }}
        </div>
        <button title="更新" :disabled="busy" @click="load()">
          <RefreshCw :size="16" />
        </button>
      </header>
      <section ref="log">
        <article v-if="!state.messages.length">
          <Orbit :size="56" :stroke-width="1.45" />
          <h1>{{ bot }}</h1>
          <p>どんな作業を依頼しますか？</p>
          <button
            v-for="s in [
              '依頼文をまとめる',
              '作業の優先順位を決める',
              '確認事項を洗い出す',
            ]"
            :key="s"
            :disabled="busy"
            @click="draft = s + '\n' + draft"
          >
            {{ s }}
          </button>
        </article>
        <div
          class="message"
          v-for="(m, i) in state.messages"
          :key="i"
          :class="m.role"
        >
          <small
            >{{ m.role === "user" ? "自分" : bot }}　{{
              new Date(m.time).toLocaleString("ja-JP")
            }}</small
          >
          <p>{{ m.text }}</p>
          <button title="コピー" @click="copy(m.text, i)">
            <component :is="copied === i ? Check : Copy" :size="15" />
          </button>
        </div>
      </section>
      <form @submit.prevent="send">
        <div v-if="error || !state.key" role="alert">
          {{ error || "Gemini API キーが未設定です" }}
        </div>
        <div class="editor">
          <textarea
            v-model="draft"
            :disabled="busy"
            maxlength="4000"
            placeholder="メッセージを入力"
            @keydown.meta.enter.prevent="send"
            @keydown.ctrl.enter.prevent="send"
          ></textarea>
          <div>
            <small>{{
              busy
                ? "応答を待っています…"
                : "Enter で改行　⌘ / Ctrl + Enter で送信"
            }}</small
            ><button
              type="submit"
              aria-label="送信"
              :disabled="busy || !draft.trim() || !state.key"
            >
              <ArrowUp :size="21" />
            </button>
          </div>
        </div>
      </form>
    </main>
  </div>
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
  font: 14px system-ui;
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
  button {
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
</style>
