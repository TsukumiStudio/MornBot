<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import { Check, Copy, Reply } from "@lucide/vue";
import { Share } from "@capacitor/share";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import type { Snapshot } from "../api";
import { client, mobile } from "./client";
import { canReply, conversation } from "./chat";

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
}>();
const md = new MarkdownIt({ html: false, breaks: true }).disable([
  "image",
  "link",
  "autolink",
]);
const render = (text: string) => DOMPurify.sanitize(md.render(text));
const thread = computed(() =>
  conversation(props.state.messages, props.state.cards),
);
const copied = ref<number>();
async function copy(text: string, id: number) {
  if (mobile) await Share.share({ text });
  else await navigator.clipboard.writeText(text);
  copied.value = id;
}
const log = ref<HTMLElement>();
const content = ref<HTMLElement>();
let follow = true;
function bottom() {
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
  follow = true;
}
function onScroll() {
  const el = log.value;
  if (!el) return;
  follow = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
}
const observer = new ResizeObserver(() => {
  if (follow) bottom();
});
onMounted(() => {
  bottom();
  observer.observe(log.value!);
  observer.observe(content.value!);
});
onUnmounted(() => observer.disconnect());
watch(
  [
    () => props.state.messages.at(-1)?.id,
    () => props.state.messages.at(-1)?.time,
    () => props.state.cards.find((c) => !c.answer)?.id,
  ],
  bottom,
  { flush: "post" },
);
defineExpose({ bottom });
</script>

<template>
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
        <img :src="'./icon.png'" width="68" alt="" />
        <h1>{{ bot }}</h1>
        <p>どんな作業を依頼しますか？</p>
        <button
          v-for="s in [
            '依頼文をまとめる',
            '作業の優先順位を決める',
            '確認事項を洗い出す',
          ]"
          :key="s"
          :disabled="busy || offline"
          @click="$emit('suggest', s)"
        >
          {{ s }}
        </button>
      </article>
      <div
        v-for="({ message: m, card: c }, i) in thread.rows"
        :key="m?.id ?? (c ? 'q' + c.id : 'm' + i)"
        :id="c && !c.answer ? 'question-' + c.id : undefined"
        class="message"
        :class="[m?.role, { question: c && !c.answer }]"
      >
        <div class="byline">
          <strong>{{
            m?.role === "user" ? "自分" : c?.kind === "choice" ? "mdeck" : bot
          }}</strong>
          <small v-if="m">{{
            new Date(m.time).toLocaleString("ja-JP", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })
          }}</small>
          <button
            v-if="m"
            title="コピー・共有"
            aria-label="コピー・共有"
            @click="copy(m.text, m.id ?? m.time)"
          >
            <component
              :is="copied === (m.id ?? m.time) ? Check : Copy"
              :size="15"
            />
          </button>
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
                primary: n === 0 && ['operation', 'dispatch'].includes(c.kind),
              }"
              :disabled="
                busy || state.paused || (c.kind === 'chat' && state.thinking)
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
        <div v-else-if="m" class="body" v-html="render(m.text)"></div>
      </div>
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
          <button :disabled="busy" @click="$emit('release', state.unconfirmed)">
            確認済み・追跡を解除
          </button>
        </template>
      </details>
    </div>
  </section>
</template>
