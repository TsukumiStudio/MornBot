<script setup lang="ts">
import { ref } from "vue";
import { KeyRound, Settings2, Network } from "@lucide/vue";
import type { Action, Snapshot } from "../api";

const props = defineProps<{ state: Snapshot; busy: boolean }>();
const emit = defineEmits<{ act: [action: Action]; connect: [] }>();
const apiKey = ref("");
const changing = ref(false);
function storeKey() {
  const text = apiKey.value.trim();
  if (!text || props.busy) return;
  apiKey.value = "";
  changing.value = false;
  emit("act", { kind: "saveKey", text });
}
</script>
<template>
  <div class="settingsGroup">
    <h3><KeyRound :size="18" />Gemini API</h3>
    <div class="setting">
      <div>
        有料 API
        <small
          >{{ state.key ? "キー保存済み" : "キー未設定" }} ·
          {{ state.model }}</small
        >
      </div>
      <button
        role="switch"
        aria-label="有料 API"
        :aria-checked="state.enabled"
        :disabled="busy || !state.key"
        @click="emit('act', { kind: state.enabled ? 'disable' : 'enable' })"
      ></button>
    </div>
    <div v-if="(state.key && !changing) || state.paused" class="row">
      <button
        v-if="state.key && !changing"
        :disabled="busy"
        @click="changing = true"
      >
        キーを変更
      </button>
      <button
        v-if="state.paused"
        :disabled="busy"
        @click="emit('act', { kind: 'resume' })"
      >
        推論を再開
      </button>
    </div>
    <form class="key" v-if="!state.key || changing" @submit.prevent="storeKey">
      <div class="row">
        <label
          ><input
            v-model="apiKey"
            type="password"
            aria-label="Gemini API キー"
            autocomplete="off"
            spellcheck="false"
            :disabled="busy"
            :placeholder="
              state.key ? '新しいキーを入力' : 'Gemini API キーを入力'
            "
        /></label>
        <button
          type="button"
          v-if="changing"
          :disabled="busy"
          @click="
            apiKey = '';
            changing = false;
          "
        >
          キャンセル
        </button>
        <button class="primary" :disabled="busy || !apiKey.trim()">
          キーを保存
        </button>
      </div>
      <small>{{
        state.key
          ? "キーを変更すると有料 API は無効になります。"
          : "キーはこの Mac に保存されます。保存後に有料 API を有効にしてください。"
      }}</small>
    </form>
  </div>
  <div class="settingsGroup">
    <h3><Settings2 :size="18" />アプリ</h3>
    <div class="setting">
      ログイン時に自動起動
      <button
        role="switch"
        aria-label="ログイン時に自動起動"
        :aria-checked="!!state.login"
        :disabled="busy"
        @click="emit('act', { kind: 'login' })"
      ></button>
    </div>
    <div class="setting">
      <div role="status">
        {{ state.updateStatus }}<small>起動時と6時間ごとに確認</small>
      </div>
      <button :disabled="busy" @click="emit('act', { kind: 'update' })">
        更新を確認
      </button>
    </div>
    <div class="setting">
      エージェント定義
      <button
        :disabled="busy"
        aria-label="エージェント定義を再読み込み"
        @click="emit('act', { kind: 'reload' })"
      >
        再読み込み
      </button>
    </div>
  </div>
  <div class="settingsGroup">
    <h3><Network :size="18" />端末間の接続</h3>
    <div class="setting">
      <div>
        他の端末からの接続を許可
        <small>両方の端末で Tailscale を起動してください。</small>
        <small v-if="state.address">接続先　{{ state.address }}</small>
      </div>
      <button
        role="switch"
        aria-label="他の端末からの接続を許可"
        :aria-checked="state.remote"
        :disabled="busy"
        @click="emit('act', { kind: 'remote' })"
      ></button>
    </div>
    <button :disabled="busy" @click="emit('connect')">別の Mac に接続</button>
  </div>
</template>
