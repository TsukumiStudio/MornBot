# MornBot

Mac 上の mdeck と Gemini API をつなぐ Electron アプリ。Windows と iOS からは Tailscale 経由で Mac に接続する。データベースはホストの SQLite に置く。

## 起動

Node.js 24.22.1 以上と npm を使用する。依存関係は `npm ci` で復元する。

| コマンド | 用途 |
| --- | --- |
| `npm run dev` | Electron と Vue の開発 |
| `npm run check` | ESLint、Vitest、型検査、ビルド |
| `npm run pack` | Mac 版のアプリと配布用 DMG を署名・公証し、検証して dist/release に出力 |
| `npm run pack:dmg` | 既存の署名・公証済みアプリから DMG 作成工程だけを再実行 |
| `npm run verify:mac -- <パス>` | 現在のバージョンの .app、.zip、.dmg の署名と公証を検証 |
| `npm run windows` | Windows 用の NSIS インストーラーを作成 |
| `npm run mobile` | Vue のビルドを iOS と Android に同期 |

ウィンドウを閉じてもホストは動き続ける。終了はトレイから行う。全 bot の推論停止は新規推論を止める。既に受け付けたタブ作業はチャットの「停止」で個別に Esc を送る。

## ホストの設定

1. mdeck を起動し、「mdeck の担当を追加」で owner を取り込む。複数タブが同じ owner を持つ場合は操作を拒否する。
2. 「設定」で Gemini API キーを保存する。保存先はこの Mac の秘密ストアの `mornbot-gemini-api-key`。0.2.4 以降は共通の `gemini-api-key` を読み書きしない。旧版からの自動取り込みも行わない。Google 側の支出上限を確認し、「設定」で有効にする。許可は次回起動にも引き継ぐ。
3. モデル欄で Gemini、Flex、Batch、担当タブへの直接依頼を選ぶ。直接依頼は Gemini を呼ばない。別件の初期化は作業中のタブでは行わない。
4. 通知を使う場合は mdeck 側で担当ごとの Webhook を登録する。ローカルの 47361 番を使う。通知の本文は採用せず、依頼中のタブから回答を照会する。未完了の依頼は5秒おきにも照会する。
5. リモート操作は「他の端末からの接続を許可」で開始する。別の Mac では「別の Mac に接続」からホストの Tailscale IPv4 を指定し、両端末の番号を照合する。接続中は全担当の閲覧・操作が可能。受け付ける接続は Tailscale の TCP 47362 に限定する。再接続時は再承認が必要。

Electron の userData に `morn.sqlite`、`bot-records/`、任意の `bots.yaml` を置く。設定を編集したら「bot 定義を再読込」を使う。新規作成するタブには既存の作業ディレクトリの絶対パスと agent を指定する。

```yaml
rules: 日本語で簡潔に報告する。
bots:
  - name: Review
    role: 調査依頼の整理
    model: gemini-3.5-flash-lite
    mode: standard
    agent: codex
```

## 運用上の制約

- 定時処理は日本時間の5項目 cron。タブ状態・入力履歴・チャット・未回答カードを調べる。mdeck 未接続時は実行しない。
- モデルによるタブ操作は承認カードを使う。既存タブの自動承認設定は引き継ぐ。新規タブ作成と設定更新は自動承認を有効にする。依頼文の検査だけでは実行先の権限を制限できない。タブ側でも権限を絞る。
- 入力の長さは送信前の見積もりで制限する。古い履歴の要約は直近50件の冒頭から抜粋する。費用表示はキャッシュ保存料や応答不明分の予約を含む概算。利用回数は生成・キャッシュ作成の予約件数で、トークン計測と Batch の進捗照会は含まない。
- 秘密情報のマスキングは既知形式のみ。画像内の文字は検査しない。鍵や認証画面は送らない。端末には最近の履歴が残る。共有端末では使わない。
- iOS の通知には署名、Push Notifications の権限と、秘密ストアの `mornbot-apns.json` が必要。項目は teamId、keyId、privateKey、production。通知に会話本文は含めない。
- GitHub Actions は検証用。配布は自動実行しない。Mac 配布版は起動時と6時間ごとに更新を確認する。設定から手動確認も可能。非公開の GitHub Releases を確認するには Homebrew 版 GitHub CLI で閲覧権限のあるアカウントにログインする。MornDrop だけに置いた版は検出しない。

## 接続の検証と復旧

- macOS で mdeck がインストールされていれば、テストは独立した一時サーバーを起動する。タブへの送信と完了通知を実際に通し、回答はテスト用のフックで返す。
- Tailscale 接続済みの Mac では `MORNBOT_TAILSCALE_TEST=1 npm run check` で同一端末の Tailscale アドレスを使う通信試験も実行できる。テスト用の履歴だけを使い、試験終了時にポートを閉じる。
- Gemini が認証・課金を拒否した場合、推論は再起動後も無効になる。API キーの所属プロジェクト、前払い残高、支出上限を確認してから「設定」で再度有効にする。受付済みの依頼は手動で再送する前に履歴を確認する。
- Gemini が無効でも、担当を追加して「mdeck へ直接依頼」を選べばタブに依頼できる。実行先のエージェントの利用枠は消費する。
