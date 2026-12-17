# 配布前の確認

## 共通

- バージョンは package.json、iOS の MARKETING_VERSION、Android の versionName を揃える。iOS の CURRENT_PROJECT_VERSION と Android の versionCode は配布ごとに増やす。
- npm ci と npm run check を実行する。モバイル版には npm run mobile でビルド済みの Vue とネイティブプラグインを同期する。
- SQLite、履歴、API キーや署名鍵をパッケージに含めない。配布する ZIP を展開して別のユーザーデータ領域で起動し、既存のホストが立ち上がっただけではないことを確かめる。

## macOS

配布時は `npm run pack` を使う。ローカルのキーチェーンに秘密鍵付きの Developer ID Application 証明書、秘密ストアに公証用の App Store Connect API キーが必要。複数のチームの証明書が見つかると停止する。

成功時だけ `dist/release/MornBot-<バージョン>-mac-<アーキテクチャ>/` にアプリと ZIP が揃う。既存の配布物は上書きしない。同じバージョンの再ビルドが必要なら、前の出力を退避してから実行する。GitHub Actions の Mac ジョブはビルドだけを確認し、未署名の成果物は配布しない。

`npm run verify:mac -- <パス>` で配布前やダウンロード後の検証をやり直せる。ZIP は一時フォルダに展開し、検証用コピーにダウンロード属性を付ける。検証に失敗した場合は属性を削除したり、セキュリティ設定を変更したりせず、該当工程を修正して作り直す。

- Electron のヘルパーとフレームワークも Developer ID Application で署名する。Hardened Runtime とタイムスタンプを有効にして、署名後に codesign の deep・strict 検証を通す。
- 署名済みアプリを ditto の keepParent 付きで ZIP にまとめて Apple 公証に提出する。Accepted の後、元のアプリにチケットを staple して validate する。配布用 ZIP はチケット添付後に作り直す。
- 配布用 ZIP を展開し、codesign、Gatekeeper の実行可否、起動、SQLite 作成を確認する。

### DMG で渡す場合

`npm run pack` の出力がある状態で `npm run pack:dmg` を実行する。アプリに加えてディスクイメージにも Developer ID 署名と公証チケットを付ける。DMG を読み取り専用でマウントし、中のアプリも再検証する。

ZIP で配送する場合は DMG を1つだけ格納する。展開後の DMG に対して `npm run verify:mac -- <DMGのパス>` を実行する。利用者は DMG 内の MornBot を Applications にドラッグし、アプリケーションフォルダから起動する。

## Windows

- NSIS インストーラーと展開済みアプリは別々に検証する。展開版は作業専用のディレクトリで起動し、ホスト用 DB を作成せず接続画面に入ることを確認する。
- 非対話の SSH セッションではウィンドウがあっても MainWindowHandle が 0 になる場合がある。プロセスの存在だけで描画成功と判定しない。検証用のコピーから配布版の main を起動し、Electron の did-finish-load 後に接続先入力と接続ボタンが表示されていることを確認する。

## iOS

- App Store Connect のアプリ、Bundle ID、Push Notifications の有効化を照合する。署名権限を持つ TestFlight 用の API キーを使う。アプリ情報を読み取れる鍵でもクラウド署名が拒否される場合がある。
- 実機用の Release アーカイブを作成する。arm64、アプリアイコン、画面方向、public/index.html の存在を確認する。
- 未署名でアーカイブした場合、エクスポート前に App.entitlements を使ってアプリをアドホック署名する。プッシュ通知の権限を配布署名へ引き継ぐために必要。
- アップロード後は App Store Connect の buildUploads と builds を分けて確認する。前者が PROCESSING の間は後者にまだ出ない場合がある。署名失敗による AWAITING_UPLOAD を配布済みと数えない。
- ビルドの処理状態、輸出コンプライアンス、内部テストの状態、テスターの割り当てを個別に確認する。通知の実配信は実機で確認する。

## Android

- JDK 21、Android SDK Platform 36、対応する Build Tools を用意する。Android プロジェクトで Gradle Wrapper の assembleDebug を実行する。デバッグ APK は配布用のリリース署名とは異なる。
