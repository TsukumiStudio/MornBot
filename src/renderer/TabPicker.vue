<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  PanelsTopLeft,
  RefreshCw,
  Search,
  Check,
  CircleAlert,
} from "@lucide/vue";
import type { Action, Snapshot } from "../api";
import { matchesSearch } from "./chat";

const props = defineProps<{
  state: Snapshot;
  bot: string;
  busy: boolean;
  listing?: "loading" | "failed";
  error: string;
}>();
const emit = defineEmits<{
  close: [];
  refresh: [];
  assign: [action: Action];
}>();
const dialog = ref<HTMLDialogElement>();
const loading = computed(() => props.listing === "loading");
const keyboard = matchMedia("(pointer: fine)").matches;
const version = props.state.binding?.tab ?? "";
const selected = ref(version);
const mode = ref("existing");
const filter = ref("");
const name = ref(
  [...(/^\d+$/.test(props.bot) ? "Tab-" + props.bot : props.bot)]
    .slice(0, 32)
    .join(""),
);
const cwd = ref("");
const runner = ref("codex");
const modes = [
  { value: "existing", label: "既存タブ", action: "割り当てる" },
  { value: "new", label: "新規作成", action: "作成して割り当て" },
];
if (version)
  modes.push({
    value: "none",
    label: "割り当てなし",
    action: "割り当てを解除",
  });
const states: Record<string, string> = {
  idle: "待機中",
  done: "完了",
  working: "作業中",
  starting: "起動中",
  waiting: "回答待ち",
  blocked: "確認待ち",
  auth_required: "ログイン待ち",
};
function runnerName(agent: string) {
  return agent === "claude"
    ? "Claude Code"
    : agent === "codex"
      ? "Codex"
      : agent;
}
const results = computed(
  () =>
    props.state.availableTabs?.filter((t) =>
      matchesSearch(t.name + " " + runnerName(t.agent), filter.value),
    ) ?? [],
);
const stale = computed(() => (props.state.binding?.tab ?? "") !== version);
const changing = computed(
  () => mode.value !== "existing" || selected.value !== version,
);
const invalidName = computed(
  () =>
    !/^[\p{L}\p{N}_-]{1,32}$/u.test(name.value.trim()) ||
    /^\d+$/.test(name.value.trim()),
);
const canAssign = computed(() => {
  if (
    props.busy ||
    props.state.running ||
    props.state.thinking ||
    stale.value ||
    !changing.value
  )
    return false;
  if (mode.value === "new") return !invalidName.value;
  if (mode.value === "none") return !!version;
  return !props.listing && results.value.some((t) => t.id === selected.value);
});
const cancels = computed(
  () =>
    version &&
    canAssign.value &&
    props.state.cards.some(
      (c) =>
        !c.answer &&
        (c.kind === "dispatch" ||
          (c.kind === "operation" && c.prompt.startsWith("mdeck_"))),
    ),
);
function assign() {
  if (!canAssign.value) return;
  emit(
    "assign",
    mode.value === "new"
      ? {
          kind: "createTab",
          version,
          text: name.value.trim(),
          cwd: cwd.value,
          agent: runner.value,
        }
      : {
          kind: "bindTab",
          version,
          tab: mode.value === "none" ? "" : selected.value,
        },
  );
}
function revealSelection() {
  const list = dialog.value?.querySelector(".tabList");
  if (!list || props.listing) return;
  const row = list.querySelector("input:checked")?.closest("label");
  if (row) row.scrollIntoView({ block: "nearest" });
  else list.scrollTop = 0;
}
onMounted(() => {
  dialog.value?.showModal();
  revealSelection();
});
onBeforeUnmount(() => dialog.value?.close());
watch([() => props.listing, mode, selected, filter], revealSelection, {
  flush: "post",
});
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="tabTitle"
    class="promptDialog picker"
    @close="emit('close')"
    @cancel="busy && $event.preventDefault()"
    @drop.stop
  >
    <form @submit.prevent="assign">
      <h2 id="tabTitle"><PanelsTopLeft :size="21" />mdeck タブの割り当て</h2>
      <p>{{ bot }} の会話履歴は残ります。</p>
      <div class="segments" role="radiogroup" aria-label="割り当て">
        <label v-for="item in modes" :key="item.value">
          <input
            type="radio"
            name="tabMode"
            v-model="mode"
            :value="item.value"
            :disabled="busy"
          />
          {{ item.label }}
        </label>
      </div>
      <template v-if="mode === 'existing'">
        <div class="filterRow">
          <label class="search">
            <Search :size="17" />
            <input
              type="search"
              :autofocus="keyboard"
              v-model="filter"
              :disabled="busy"
              aria-label="タブを検索"
              placeholder="タブ名・実行環境"
              @keydown.enter.prevent
            />
            <small role="status" v-if="!listing && state.availableTabs"
              >{{ results.length }}件</small
            >
          </label>
          <button
            class="iconButton"
            type="button"
            aria-label="一覧を更新"
            title="一覧を更新"
            @click="emit('refresh')"
            :disabled="busy || loading"
          >
            <RefreshCw :size="17" />
          </button>
        </div>
        <div
          class="tabList"
          role="radiogroup"
          aria-label="既存タブ"
          :aria-busy="loading"
        >
          <div v-if="listing === 'failed'" role="alert">
            接続を確認して一覧を更新してください。
          </div>
          <div
            v-else-if="loading || !results.length"
            class="listEmpty"
            role="status"
          >
            {{
              loading
                ? "タブを読み込み中…"
                : !state.availableTabs
                  ? "ホストで mdeck を起動してください。"
                  : state.availableTabs.length
                    ? "該当するタブはありません。"
                    : "割り当て可能なタブはありません。"
            }}
          </div>
          <template v-else>
            <label v-for="t in results" :key="t.id">
              <input
                type="radio"
                name="tab"
                v-model="selected"
                :value="t.id"
                :disabled="busy"
              />
              <span class="tabInfo">
                <strong>{{ t.name }}</strong>
                <small
                  >{{ runnerName(t.agent) }}
                  <span v-if="t.id === version"
                    ><Check :size="14" />割り当て中</span
                  >
                </small>
              </span>
              <small class="tabState" :data-state="t.state">{{
                states[t.state] ?? "状態不明"
              }}</small>
            </label>
          </template>
        </div>
      </template>
      <p v-else-if="mode === 'none'">
        「{{ state.binding?.name }}」を閉じずに割り当てを解除します。
      </p>
      <div v-else class="newTab">
        <label
          >タブ名
          <input
            v-model="name"
            :disabled="busy"
            required
            :aria-invalid="invalidName"
            maxlength="32"
          />
          <small v-if="invalidName"
            >文字・数字・ハイフン・下線を使い、数字だけの名前は避けてください。</small
          >
        </label>
        <label
          >実行環境
          <select v-model="runner" :disabled="busy">
            <option value="codex">Codex</option>
            <option value="claude">Claude Code</option>
          </select>
        </label>
        <label
          >作業フォルダ（ホストの Mac）
          <input
            v-model="cwd"
            :disabled="busy"
            placeholder="空欄ならホームで起動"
            spellcheck="false"
          />
        </label>
      </div>
      <p v-if="stale" role="alert">
        割り当てが変更されました。いったん閉じて開き直してください。
      </p>
      <p v-else-if="state.running || state.thinking" role="status">
        作業中は割り当てを変更できません。
      </p>
      <p v-else-if="mode === 'new' || cancels" class="warning">
        <CircleAlert :size="17" />
        <span
          ><template v-if="mode === 'new'"
            >新しいタブでは自動承認が有効です。</template
          ><template v-if="cancels"
            >承認待ちのタブ依頼は取り消されます。</template
          ></span
        >
      </p>
      <div v-if="error" role="alert">{{ error }}</div>
      <div class="row actions">
        <button
          class="cancel"
          type="button"
          :disabled="busy"
          @click="dialog?.close()"
        >
          キャンセル
        </button>
        <button class="primary" :disabled="!canAssign">
          {{ modes.find((m) => m.value === mode)?.action }}
        </button>
      </div>
    </form>
  </dialog>
</template>
