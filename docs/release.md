# 配布前の確認

## 共通

- バージョンは package.json、iOS の MARKETING_VERSION、Android の versionName を揃える。iOS の CURRENT_PROJECT_VERSION と Android の versionCode は配布ごとに増やす。
- npm ci と npm run check を実行する。モバイル版には npm run mobile でビルド済みの Vue とネイティブプラグインを同期する。
- SQLite、履歴、API キーや署名鍵をパッケージに含めない。配布する ZIP を展開して別のユーザーデータ領域で起動し、既存のホストが立ち上がっただけではないことを確かめる。

## macOS

- Electron のヘルパーとフレームワークも Developer ID Application で署名する。Hardened Runtime とタイムスタンプを有効にして、署名後に codesign の deep・strict 検証を通す。
- 署名済みアプリを ditto の keepParent 付きで ZIP にまとめて Apple 公証に提出する。Accepted の後、元のアプリにチケットを staple して validate する。配布用 ZIP はチケット添付後に作り直す。
- 配布用 ZIP を展開し、codesign、Gatekeeper の実行可否、起動、SQLite 作成を確認する。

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
