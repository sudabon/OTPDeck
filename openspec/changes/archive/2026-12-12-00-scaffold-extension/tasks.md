# Tasks

## 1. 検証スパイク: CSP `connect-src 'none'` と WXT 本番ビルド

- [x] 1.1 リポジトリの外の作業用ディレクトリで WXT の React テンプレートを初期化し、popup をサイドパネルに置き換え、ビルドコマンドのときだけ CSP `script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:` を manifest に入れる。検証: `wxt build` が成功し、生成された `manifest.json` の `content_security_policy.extension_pages` が上記と一致する。開発サーバーで生成される manifest には入らず、manifest の設定関数でビルドコマンドと開発サーバーを判別できる
- [x] 1.2 1.1 の本番ビルドを Chrome の「パッケージ化されていない拡張機能を読み込む」で読み込む。検証: サイドパネルに React の描画が出て、サイドパネルとサービスワーカーの DevTools コンソールに CSP 違反が1件も出ない。生成された HTML に `src` のないインラインの `script` がない
- [x] 1.3 1.2 の状態で、サイドパネルとサービスワーカーの両方の DevTools から外部オリジンへの `fetch` と `WebSocket` を試し、サイドパネルとサービスワーカーの間で `chrome.runtime.sendMessage` を往復させ、サイドパネルに data URL と blob URL の画像を表示させる。検証: 外部への接続は両方で CSP 違反として失敗し、メッセージは往復でき、画像は表示される
- [x] 1.4 スパイクの結果を design.md の Risks の CSP の項に追記する。想定と違う箇所があれば、`'self'` を許可する範囲を決めて spec の CSP 文字列と design.md の D5 を直してから 2 へ進む。検証: design.md に結果と判断が記録されている

## 2. プロジェクトの初期化

- [x] 2.1 一時ディレクトリで WXT の React テンプレートを pnpm で初期化し、リポジトリ直下へ移す。既存の `README.md` と `LICENSE` は上書きしない。検証: `pnpm install` が成功し、`pnpm-lock.yaml` が生成され、`git diff README.md LICENSE` が空である
- [x] 2.2 テンプレートのサンプル（`entrypoints/popup/`、`entrypoints/content.ts`、サンプルのコンポーネントと画像）を削除する。検証: `entrypoints/` に `background.ts` だけが残り、`pnpm build` の manifest に `content_scripts`、`host_permissions`、`action.default_popup` がない
- [x] 2.3 `package.json` を整える: 依存は正確なバージョンで書く、`packageManager` で pnpm のバージョンを固定する、`engines` に Node 20 以上を書く、スクリプト `dev` `build` `typecheck` `lint` `format` `test` `test:manifest` と `postinstall`（`wxt prepare`）を置く、依存のビルドスクリプトの許可リストに必要なもの（esbuild など）だけを入れる。検証: `pnpm install --frozen-lockfile` が成功する。`package.json` の依存のバージョンを1つ書き換えると `pnpm install --frozen-lockfile` が失敗する（確認後に戻す）
- [x] 2.4 `.gitignore` に `.output/`、`.wxt/`、`node_modules/` が入っていることを確かめる。検証: `pnpm build` の後に `git status` を見て、生成物が未追跡ファイルとして現れない

## 3. 開発ツールと lint による境界

- [x] 3.1 `tsconfig.json` を `.wxt/tsconfig.json` の継承とし、`strict` と `noUncheckedIndexedAccess` を有効にする。検証: `pnpm exec tsc --showConfig` の出力に両方が `true` で現れ、`pnpm typecheck` が通る
- [x] 3.2 ESLint の flat config に typescript-eslint、React Hooks のルール、Prettier と競合するルールの無効化を入れる。検証: `pnpm lint` がエラーなしで終わる
- [x] 3.3 `src/core/**` に `no-restricted-imports`（`react`、`react-dom`、`react/*`、`wxt`、`wxt/*`、`#imports`、`@wxt-dev/*`）と `no-restricted-globals`（`chrome`、`browser`、`window`、`document`）を設定する。検証: `src/core/` に `react` を import する一時ファイルと `chrome.runtime` を参照する一時ファイルを置くと `pnpm lint` が該当ルールで失敗し、削除すると通る
- [x] 3.4 リポジトリ全体に、`no-console`（ロガーのファイルだけ除外）、ネットワーク API（`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`）の禁止、`chrome.storage.sync` と `navigator.sendBeacon` の禁止を設定する。検証: `entrypoints/` に各違反を1つずつ書いた一時ファイルを置くと `pnpm lint` がそれぞれを検出し、削除すると通る
- [x] 3.5 Prettier を設定し、`format` スクリプトで整形と確認ができるようにする。検証: `pnpm exec prettier --check .` が通る
- [x] 3.6 Vitest を WXT の Vitest プラグイン付きで設定し、対象を `tests/unit/` にする。環境確認のテスト（`globalThis.crypto.subtle` が使えること、WXT の環境変数が解決されること）を1件置く。検証: `pnpm test` でそのテストが通る

## 4. manifest とエントリポイント

- [x] 4.1 `wxt.config.ts` に、自動インポートの無効化、React モジュール、manifest（`name`、`minimum_chrome_version: '116'`、9つの権限、`optional_host_permissions: ['<all_urls>']`、`action.default_title`、コマンド `start-qr-capture`（Alt+Shift+Q）と `open-panel`（Alt+Shift+O））を書き、CSP はビルドコマンドのときだけ入れる。検証: `pnpm build` の `.output/chrome-mv3/manifest.json` に上記がすべてあり、`tabs` と `host_permissions` がない
- [x] 4.2 `entrypoints/sidepanel/index.html`（`lang="ja"`）と `main.tsx` を作り、拡張名だけを描画する。検証: `pnpm build` の manifest に `side_panel.default_path` が生成され、読み込んだ拡張の `chrome-extension://<id>/sidepanel.html` に拡張名が表示される
- [x] 4.3 `entrypoints/background.ts` を作る。トップレベルで `setPanelBehavior({ openPanelOnActionClick: true })` を呼び、`onCommand` のリスナーを同期的に登録し、`open-panel` を受けたら await を挟まずに最初に `sidePanel.open({ windowId })` を呼ぶ。`windowId` が得られなければ何もせず、`start-qr-capture` は無視し、グローバル変数に状態を持たない。検証: `pnpm typecheck` と `pnpm lint` が通り、6 の手動確認でアイコンとショートカットからサイドパネルが開く
- [x] 4.4 ビルド成果物の検査テストを `tests/build/` に作り、`pnpm test:manifest` で実行できるようにする。対象は design.md の D12 の項目（manifest の各値と CSP の完全一致、`content_scripts` と `action.default_popup` がないこと、HTML と CSS が外部オリジンを参照しないこと、インラインスクリプトがないこと）。検証: `pnpm build && pnpm test:manifest` が通る。`permissions` に `tabs` を一時的に足すとテストが失敗する（確認後に戻す）

## 5. 伏字化とロガー

- [x] 5.1 `src/core/redact.ts` に文字列の伏字化を実装する（otpauth URI 全体、英大文字と `2`〜`7` の16文字以上の連続、前後を数字以外で区切られた6〜8桁の数字列）。検証: `tests/unit/redact.test.ts` で、発行者・アカウント名・クエリを含む otpauth URI が丸ごと伏字になること、パディング付きの Base32 が伏字になり15文字は残ること、6・7・8桁が伏字になり5桁・9桁と長い数字列の一部は残ることが通る
- [x] 5.2 オブジェクト、配列、`Error`、バイナリの伏字化を実装する（キー名による判定、再帰、`Error` の `message`・`stack`・`cause`、`ArrayBuffer`・型付き配列・`CryptoKey`、循環参照と深い入れ子の打ち切り）。検証: 単体テストで、秘密を表すキーの値が伏字になり他のキーはそのまま残ること、入力のオブジェクトが変更されないこと、循環参照で例外にならないことが通る
- [x] 5.3 `src/logging/logger.ts` に `debug` `info` `warn` `error` を実装し、すべての引数を伏字化してから `console` に渡す。本番ビルドでは `debug` と `info` を出さない。検証: `tests/unit/logger.test.ts` で `console` をスパイし、シークレット・コード・otpauth URI・パスワードを渡しても出力に現れないこと、本番モードでは `debug` と `info` が `console` を呼ばないことが通る
- [x] 5.4 サイドパネルとサービスワーカーに `error` と `unhandledrejection` のハンドラを置き、既定のコンソール出力を止めてロガーから出し直す。検証: 本番ビルドで、両方の DevTools から otpauth URI を含むメッセージの例外を `setTimeout` 内で投げ、同じく `Promise.reject` を未処理で残したとき、コンソールには伏字化されたメッセージだけが出る

## 6. 動作確認（手動）

- [x] 6.1 `pnpm dev` で拡張を読み込んだ Chrome を起動し、ツールバーの拡張アイコンをクリックする。検証: サイドパネルが開いて拡張名が表示され、ポップアップは出ない。開発時の manifest に spec の CSP が入っておらず、サイドパネルの文言を書き換えると再読み込みで反映される
- [x] 6.2 サイドパネルを開いたまま、同じウィンドウの別のタブへ切り替える。検証: サイドパネルは開いたままで同じ画面を表示している
- [x] 6.3 Alt+Shift+O（macOS では Option+Shift+O）を押す。サイドパネルが開いた状態でもう一度押す。`chrome://extensions/shortcuts` でキーを変えて押す。検証: いずれの場合もサイドパネルが開いた状態になり、閉じない
- [x] 6.4 `chrome://serviceworker-internals` でサービスワーカーを停止してから、アイコンのクリックとショートカットをそれぞれ試す。検証: どちらでもサイドパネルが開く
- [x] 6.5 本番ビルドを読み込み、サービスワーカーの DevTools で `chrome.storage.sync.get(null)` と `chrome.permissions.contains({ origins: ['<all_urls>'] })` を実行し、サイドパネルを開いて操作する間の Network パネルを見る。検証: 同期ストレージは空、`<all_urls>` は未付与（`false`）、外部オリジンへの要求は0件
- [x] 6.6 本番ビルドで、サイドパネルとサービスワーカーから外部オリジンへの `fetch` を試し、サイドパネルで `eval('1')` を実行し、data URL の画像を表示させる。検証: `fetch` と `eval` は CSP により拒否され、画像は表示される

## 7. 最終確認

- [x] 7.1 クリーンな状態から `pnpm install --frozen-lockfile` の後に `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`、`pnpm test:manifest` を順に実行する。検証: すべてが終了コード0で終わる
- [x] 7.2 Phase 0 の受け入れ基準を満たすことを確かめる。検証: `pnpm dev` で拡張が読み込まれ、ツールバーのアイコンでサイドパネルが開く（6.1）。`pnpm build` の manifest に CSP が入っている（4.4 の `pnpm test:manifest`）
- [x] 7.3 specs/extension-shell/spec.md の全シナリオについて、確認したタスク（1、4.4、5、6 のいずれか）を対応づける。検証: 確認できていないシナリオが残っていない

## 7.3 シナリオ別の確認結果

対象は [extension-shell](specs/extension-shell/spec.md) の全28シナリオ。Chrome for Testing 159（macOS）の一時プロファイルで確認した。アプリには WXT 0.20.27 を採用し、Node 20.20.2 と 23.7.0 でクリーンインストールから同じ本番成果物を生成できた。

| シナリオ | 確認タスク | 結果 |
| --- | --- | --- |
| [本番ビルドの manifest バージョン](specs/extension-shell/spec.md#L13) | 4.4 | MV3、最小 Chrome 116 |
| [権限一覧の一致](specs/extension-shell/spec.md#L23) | 4.4 | 指定の9権限と完全一致。`tabs` 追加時は失敗 |
| [ホスト権限は任意のものだけ](specs/extension-shell/spec.md#L29) | 4.4 | `optional_host_permissions` だけに `<all_urls>` |
| [インストール直後はサイトへのアクセス権を持たない](specs/extension-shell/spec.md#L35) | 6.5 | `permissions.contains` が `false` |
| [本番ビルドに CSP が入る](specs/extension-shell/spec.md#L44) | 4.4 | CSP の完全一致。`--mode e2e` の値も本番と一致 |
| [開発ビルドには CSP を入れない](specs/extension-shell/spec.md#L49) | 1.1、6.1 | 開発用 CSP で見出しの変更と復元を確認 |
| [本番ビルドで外部への接続が遮断される](specs/extension-shell/spec.md#L55) | 1.3、6.6 | 両方で fetch と WebSocket に `connect-src` 違反 |
| [data URL と blob URL の画像は表示できる](specs/extension-shell/spec.md#L60) | 1.3、6.6 | 両方式の画像が 20×20 で表示された |
| [通常の利用でネットワーク要求が発生しない](specs/extension-shell/spec.md#L69) | 6.5 | 起動とパネル操作中の外部リクエストは 0 件 |
| [エラー情報を送信しない](specs/extension-shell/spec.md#L74) | 5.4、6.5 | 例外と未処理の Promise 拒否を発生させても外部リクエストは 0 件 |
| [同期ストレージにデータが存在しない](specs/extension-shell/spec.md#L83) | 6.5 | 操作前後の `storage.sync.get(null)` は `{}` |
| [Chrome の同期を有効にしても他の端末へ渡らない](specs/extension-shell/spec.md#L88) | 6.5、3.4 | 本番 JS とソースにストレージへの書き込み経路がなく、同期対象は空。アカウントにログインした実機間の試験は行っていない |
| [配布物が外部のリソースを参照しない](specs/extension-shell/spec.md#L97) | 4.4 | HTML、CSS の外部参照とインラインスクリプトを検査 |
| [文字列からのコード実行は拒否される](specs/extension-shell/spec.md#L102) | 6.6 | パネルで `eval` が `script-src` 違反 |
| [ロックファイルと食い違う依存は導入されない](specs/extension-shell/spec.md#L107) | 4.4、2.3、7.1 | 固定依存からビルド。React の版を変えたコピーでは `ERR_PNPM_OUTDATED_LOCKFILE` |
| [アイコンのクリックでサイドパネルが開く](specs/extension-shell/spec.md#L117) | 6.1、4.4 | ツールバーから拡張名が表示され、ポップアップなし |
| [タブを切り替えてもサイドパネルは開いたまま](specs/extension-shell/spec.md#L123) | 6.2 | 同一ウィンドウで別タブへ移動して戻っても表示を維持 |
| [サービスワーカーが停止していてもアイコンで開く](specs/extension-shell/spec.md#L128) | 6.4 | `STOPPED` でアイコンから表示 |
| [既定キーでサイドパネルが開く](specs/extension-shell/spec.md#L137) | 6.3 | Option+Shift+O で表示 |
| [開いているサイドパネルは閉じない](specs/extension-shell/spec.md#L142) | 6.3 | 同じキーの再入力で表示を維持 |
| [変更したキーで開く](specs/extension-shell/spec.md#L147) | 6.3 | Option+Shift+Y に変更して表示を確認し、既定値に復元 |
| [サービスワーカーが停止していてもショートカットで開く](specs/extension-shell/spec.md#L152) | 6.4 | `STOPPED` から `RUNNING` に変わりパネルが開いた |
| [otpauth URI は全体を伏字にする](specs/extension-shell/spec.md#L161) | 5.1、5.3、5.4 | 発行者、アカウント、クエリを含めて伏字 |
| [秘密を表すフィールドは値を伏字にする](specs/extension-shell/spec.md#L166) | 5.2、5.3 | キー名、配列、鍵素材、入力の非破壊を検査 |
| [Base32 シークレットらしい文字列を伏字にする](specs/extension-shell/spec.md#L172) | 5.1 | 15 文字と 16 文字の境界、末尾のパディングを検査 |
| [ワンタイムコードらしい数字列を伏字にする](specs/extension-shell/spec.md#L177) | 5.1 | 5〜9 桁の境界と長い数字列を検査 |
| [エラーメッセージに入力値を含めない](specs/extension-shell/spec.md#L182) | 5.3、5.4 | 両方で例外の入力 URI が出力されず、画面は拡張名だけ。Phase 0 には秘密の入力フォームがない |
| [下位の処理から来た例外も伏字にする](specs/extension-shell/spec.md#L187) | 5.2、5.4 | 例外のメッセージ、スタック、原因を検査 |
