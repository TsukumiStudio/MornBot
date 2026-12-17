<script setup lang="ts">
import { computed, h, ref, onMounted, onUnmounted } from "vue";
import {
  ArrowDown,
  Check,
  Copy,
  Reply,
  Share2,
  PanelsTopLeft,
  Settings,
  ArrowUpRight,
} from "@lucide/vue";
import { Share } from "@capacitor/share";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import type { Snapshot } from "../api";
import { client, mobile } from "./client";
import { canReply, canUseGemini, conversation } from "./chat";

const props = defineProps<{
  state: Snapshot;
  bot: string;
  busy: boolean;
  offline: boolean;
  replying?: number;
}>();
defineEmits<{
  choose: [id: number, n: number];
  reply: [id: number];
  release: [version: string];
  suggest: [text: string];
  settings: [];
  pickTab: [];
}>();
const md = new MarkdownIt({ html: false, breaks: true }).disable([
  "image",
  "link",
  "autolink",
]);
function MarkdownBody({ text }: { text: string }) {
  return h("div", {
    class: "body",
    innerHTML: DOMPurify.sanitize(md.render(text)),
  });
}
const thread = computed(() =>
  conversation(props.state.messages, props.state.cards),
);
const day = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long" });
const clock = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
});
const copied = ref<number>();
const copyError = ref<number>();
let feedback: ReturnType<typeof setTimeout>;
async function copy(text: string, id: number) {
  try {
    if (mobile) {
      await Share.share({ text });
      return;
    }
    await navigator.clipboard.writeText(text);
    copied.value = id;
    copyError.value = undefined;
  } catch {
    if (mobile) return;
    copied.value = undefined;
    copyError.value = id;
  }
  clearTimeout(feedback);
  feedback = setTimeout(() => {
    copied.value = copyError.value = undefined;
  }, 2000);
}
const log = ref<HTMLElement>();
const content = ref<HTMLElement>();
const follow = ref(true);
function bottom() {
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
  follow.value = true;
}
function onScroll() {
  const el = log.value;
  if (el) follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
}
const observer = new ResizeObserver(() => {
  if (follow.value) bottom();
});
onMounted(() => {
  bottom();
  observer.observe(log.value!);
  observer.observe(content.value!);
});
onUnmounted(() => {
  observer.disconnect();
  clearTimeout(feedback);
});
defineExpose({ bottom });
</script>

<template>
  <div class="conversation">
    <section
      ref="log"
      class="chatLog"
      role="log"
      aria-label="会話"
      @scroll="onScroll"
    >
      <div ref="content" class="thread">
        <details v-if="thread.archived.length" class="archive">
          <summary>以前の質問と回答（{{ thread.archived.length }}）</summary>
          <div v-for="c in thread.archived" :key="c.id">
            <p>{{ c.prompt }}</p>
            <strong>{{ c.answer }}</strong>
          </div>
        </details>
        <article v-if="!thread.rows.length">
          <img src="/morn.svg" width="72" height="72" alt="" />
          <h1>{{ bot }}</h1>
          <p v-if="offline">保存した会話はありません</p>
          <template v-else-if="!state.key && !state.connected">
            <p>
              {{
                client
                  ? "担当タブを選ぶか、ホストで Gemini を設定してください。"
                  : "どこに依頼しますか？"
              }}
            </p>
            <div class="starters">
              <button
                v-if="state.agentPrompt"
                class="primary"
                :disabled="busy || state.running"
                @click="$emit('pickTab')"
              >
                <PanelsTopLeft :size="17" />タブを割り当て
              </button>
              <button
                v-if="!client"
                :disabled="busy"
                @click="$emit('settings')"
              >
                <Settings :size="17" />Gemini を設定
              </button>
            </div>
          </template>
          <template v-else>
            <p>どんな作業を依頼しますか？</p>
            <div class="starters">
              <button
                v-for="s in [
                  '依頼文をまとめる',
                  '作業の優先順位を決める',
                  '確認事項を洗い出す',
                ]"
                :key="s"
                :disabled="busy || state.paused"
                @click="$emit('suggest', s)"
              >
                {{ s }} <ArrowUpRight :size="16" />
              </button>
            </div>
          </template>
        </article>
        <template
          v-for="({ message: m, card: c }, i) in thread.rows"
          :key="m?.id ?? (c ? 'q' + c.id : 'm' + i)"
        >
          <time
            v-if="
              m &&
              (!i ||
                day.format(m.time) !==
                  day.format(thread.rows[i - 1].message?.time))
            "
            class="day"
            >{{ day.format(m.time) }}</time
          >
          <div
            :id="c && !c.answer ? 'question-' + c.id : undefined"
            class="message"
            :class="[m?.role, { question: c && !c.answer }]"
          >
            <div class="byline">
              <template v-if="m?.role !== 'user'">
                <PanelsTopLeft v-if="c?.kind === 'choice'" :size="19" />
                <img v-else src="/morn.svg" width="26" height="26" alt="" />
                <strong>{{ c?.kind === "choice" ? "mdeck" : bot }}</strong>
              </template>
              <span v-else class="srOnly">自分</span>
              <template v-if="m">
                <time :title="day.format(m.time)">{{
                  clock.format(m.time)
                }}</time>
                <button
                  :title="mobile ? '共有' : 'コピー'"
                  :aria-label="mobile ? '共有' : 'コピー'"
                  @click="copy(m.text, m.id ?? m.time)"
                >
                  <component
                    :is="
                      mobile
                        ? Share2
                        : copied === (m.id ?? m.time)
                          ? Check
                          : Copy
                    "
                    :size="15"
                  />
                </button>
                <small role="status" v-if="copyError === (m.id ?? m.time)"
                  >コピーできません</small
                >
              </template>
            </div>
            <template v-if="c">
              <div class="promptText">{{ c.prompt }}</div>
              <small
                v-if="
                  c.answer &&
                  ['割り当て変更', '受付終了', '終了'].includes(c.answer)
                "
                >{{ c.answer }}</small
              >
              <div v-if="!c.answer && !offline" class="row choices">
                <button
                  v-for="(o, n) in c.options"
                  :key="n"
                  :class="{
                    primary:
                      n === 0 && ['operation', 'dispatch'].includes(c.kind),
                  }"
                  :disabled="
                    busy ||
                    state.paused ||
                    (c.kind === 'chat' &&
                      (state.thinking || !canUseGemini(state, client)))
                  "
                  @click="$emit('choose', c.id, n)"
                >
                  {{ o }}
                </button>
                <button
                  v-if="canReply(c)"
                  class="reply"
                  :aria-pressed="replying === c.id"
                  :disabled="busy || state.paused"
                  @click="$emit('reply', c.id)"
                >
                  <Reply :size="16" />{{
                    c.kind === "dispatch" || c.kind === "operation"
                      ? "変更を伝える"
                      : "自由に回答"
                  }}
                </button>
                <small v-else-if="!c.options.length"
                  >mdeck の担当タブで回答してください。</small
                >
              </div>
            </template>
            <MarkdownBody v-else-if="m" :text="m.text" />
          </div>
        </template>
        <details
          v-if="state.unconfirmed && !offline"
          :key="state.unconfirmed"
          class="recovery"
        >
          <summary>依頼の追跡を解除する</summary>
          <p v-if="client">
            ホストの Mac で担当タブを確認し、追跡を解除してください。
          </p>
          <template v-else>
            <p>
              担当タブで依頼が届いたか確認してください。追跡を解除してもタブの作業は止まらず、自動で再送もしません。
            </p>
            <button
              :disabled="busy"
              @click="$emit('release', state.unconfirmed)"
            >
              確認済み・追跡を解除
            </button>
          </template>
        </details>
      </div>
    </section>
    <button
      v-if="!follow"
      class="latest"
      aria-label="最新のメッセージへ"
      title="最新のメッセージへ"
      @click="bottom"
    >
      <ArrowDown :size="18" />
    </button>
  </div>
</template>
