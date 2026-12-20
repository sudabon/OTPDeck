# Design

## Context

- リポジトリには `SPEC.md`、`README.md`、`LICENSE` と OpenSpec の設定しかなく、拡張のコードはまだない。動機は proposal.md の Why を参照
- 実行コンテキストは、サイドパネル（React、復号済みデータを扱う唯一の場所）、サービスワーカー（起動と中継だけ）、コンテンツスクリプト（範囲選択オーバーレイだけ）の3つ。この change ではサイドパネルとサービスワーカーの器だけを作る（出典: SPEC.md『全体アーキテクチャと技術スタック > 実行コンテキストの責務』）
- 技術スタックは SPEC.md『全体アーキテクチャと技術スタック > 技術スタック』で決まっている（WXT + Vite + TypeScript strict、React 19、Vitest、pnpm）。ここでは雛形の段階で決めておくべき構成だけを扱う
- manifest の権限・CSP・コマンドは SPEC.md『セキュリティ設計 > 権限』『セキュリティ設計 > CSP』『ディレクトリ構成と manifest > wxt.config.ts』に示されている。満たすべき振る舞いは specs/extension-shell/spec.md にある
- 9つの change が並行して起票されており、manifest を持つのはこの change だけである。後続の change は、この change が作る枠（権限、CSP、ロガー、ESLint の境界）の中で実装する

## Goals / Non-Goals

**Goals:**

- `pnpm dev` で拡張が読み込まれ、ツールバーアイコンでサイドパネルが開く（SPEC.md『実装フェーズと受け入れ基準 > Phase 0: 雛形』）
- `pnpm build` の manifest が、権限・CSP・コマンドについて spec と一致することを機械的に確かめられる
- 後続の change が守るべき境界を、レビューに頼らず lint とテストで強制する: `src/core/` の純粋性、`console` の直接利用の禁止、同期ストレージとネットワーク API の利用禁止
- 伏字化ロガーとその単体テストを用意する
- 要検証事項「CSP `connect-src 'none'` が WXT の本番ビルドとサービスワーカーで問題なく動くか」に答えを出す

**Non-Goals:**

- QR 取り込み（`start-qr-capture` の処理、右クリックメニューの登録、オーバーレイ注入）は `05-add-qr-region-capture` で扱う
- 自動ロックのための alarms と idle の登録は `02-add-encrypted-vault` で扱う
- オフスクリーン文書によるクリップボード自動消去は `08-polish-v1-release` で扱う
- Playwright による E2E 基盤は `05-add-qr-region-capture` で扱う。この change の動作確認は手動とビルド成果物の検査で行う
- アイコンの作成、README、`wxt zip` による配布物は `08-polish-v1-release` で扱う
- サイドパネルの画面（セットアップ、ロック、ブラウズ）は `02-add-encrypted-vault` 以降で扱う
- CI（GitHub Actions など）の構築。SPEC.md に記載がないため、この change では行わない

## Decisions

### D1. プロジェクトをリポジトリ直下に置く

SPEC.md『ディレクトリ構成と manifest』はルートを `totp-tree/` としているが、このリポジトリ（OTPDeck）の直下にそのまま展開する。`entrypoints/`、`src/`、`tests/` の配置は SPEC.md の構成に合わせる。

- 理由: 拡張1つだけのリポジトリなので、サブディレクトリを挟むとスクリプト実行や OpenSpec との並存が煩雑になるだけで得るものがない
- 代替案: `totp-tree/` サブディレクトリに置く。SPEC.md の表記には忠実だが、上記の理由で採らない
- 既存の `README.md` と `LICENSE` は残す。WXT の初期化は空でないディレクトリでは失敗しうるため、一時ディレクトリで初期化してから必要なファイルだけを移す

### D2. WXT の React テンプレートから始め、サンプルの popup とコンテンツスクリプトを消す

WXT の React テンプレートで初期化し、`@wxt-dev/module-react` を使う。テンプレートに含まれる `entrypoints/popup/` と `entrypoints/content.ts` は削除する。

- 理由: テンプレートのコンテンツスクリプトは特定サイトへのマッチを持ち、そのままだと manifest に `content_scripts` とホスト権限が加わる。popup が残ると、ツールバーアイコンのクリックでポップアップが開いてしまう。どちらも spec に反する
- 代替案: Vite と手書きの manifest で組む。WXT が生成する `side_panel.default_path` やエントリポイントの扱いを自前で持つことになるため採らない（出典: SPEC.md『全体アーキテクチャと技術スタック > 技術スタック』）

### D3. WXT の自動インポートを無効にし、明示的に import する

`wxt.config.ts` で自動インポートを切り、`defineBackground` などは WXT のモジュールから明示的に import する。

- 理由: 自動インポートが有効だと、`src/core/` のファイルが import 文を書かずに WXT のユーティリティや `browser` を使えてしまい、D7 の `no-restricted-imports` による境界をすり抜ける
- 代替案: 自動インポートを残し、境界は `no-restricted-globals` だけで守る。WXT が提供する名前を網羅し続ける必要があり、漏れやすいため採らない

### D4. chrome API は `chrome.*` を直接使う

拡張は Chrome 専用なので、`chrome.*` を直接呼び、型は `@types/chrome` から得る。

- 理由: SPEC.md『ディレクトリ構成と manifest > background.ts の骨格』が `chrome.*` で書かれており、`chrome.sidePanel` のような Chrome 固有 API の型もそのまま使える
- 代替案: WXT の `browser` を使う。他ブラウザ対応の予定がなく、Chrome 固有 API ではどのみち `chrome` 側の型を見るため、間接化する利点がない

### D5. manifest は SPEC.md の wxt.config.ts を基に、CSP の条件だけを「ビルドコマンドかどうか」で判定する

権限、任意ホスト権限、`action.default_title`、`minimum_chrome_version`、コマンド2件は SPEC.md『ディレクトリ構成と manifest > wxt.config.ts』のとおりにする。CSP は、WXT の設定関数が受け取る環境のうち、モード（`mode`）ではなくコマンド（`build` か開発サーバーか）で判定し、`wxt build` で作るすべての成果物に入れる。spec でいう「本番ビルド」は配布用の `wxt build`（既定のモード `production`）の成果物、「開発ビルド」は開発サーバー（`wxt`）が生成するものを指す。E2E 用ビルド（モード `e2e`）は本番ビルドではないので、`05-add-qr-region-capture` が `host_permissions` を足しても spec の権限要件には反しない。一方で CSP はビルドコマンドで判定するため、E2E 用ビルドにも入る。

- 理由: `05-add-qr-region-capture` は E2E 用にモード `e2e` のビルドを作る。SPEC.md のように `mode === 'production'` で判定すると E2E 用ビルドに CSP が入らず、CSP の下で動くことを E2E で確かめられなくなる
- 代替案: SPEC.md のとおり `mode === 'production'` で判定する。上記の理由で採らない
- `action` は空でも必ず宣言する。`action` キーがないとツールバーアイコンのクリックを扱えない
- `side_panel.default_path` は手で書かず、WXT が `entrypoints/sidepanel/` から生成するものを使う。タブ単位ではなくウィンドウ共通のサイドパネルになるため、タブを切り替えても開いたままになる

### D6. 権限とコマンドは最終形をこの change で宣言する

SPEC.md『セキュリティ設計 > 権限』の9権限と `<all_urls>`（任意）を、使うのが後のフェーズであってもここで宣言する。コマンドも `start-qr-capture`（既定 Alt+Shift+Q）と `open-panel`（既定 Alt+Shift+O）の両方を宣言する。

- 理由: 権限は extension-shell の spec が持つ契約である。フェーズごとに権限を足すと、並行して起票される複数の change が同じ要件を MODIFIED で書き換えることになり、衝突する。v1 の完成まで配布しないので、未使用の権限を一時的に持っても利用者への影響はない
- 代替案: 各フェーズで必要になった権限だけを足していく（その時点での最小権限）。上記の衝突が起きるため採らない
- `start-qr-capture` は宣言だけで、この change ではハンドラを持たない。05 までの開発ビルドでは Alt+Shift+Q を押しても何も起きない

### D7. サービスワーカーは `setPanelBehavior` と `open-panel` のハンドラだけを持つ

サービスワーカーの起動のたびにトップレベルで `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` を呼ぶ。`chrome.commands.onCommand` のリスナーもトップレベルで同期的に登録し、`open-panel` を受けたら、await を挟まずに最初に `chrome.sidePanel.open({ windowId })` を呼ぶ。タブの情報がなく `windowId` が得られないときは何もしない。

- 理由: SPEC.md『実装フェーズと受け入れ基準 > Phase 0』は「`setPanelBehavior` だけの background」としているが、`open-panel` コマンドを宣言する以上、ハンドラがないと効かないショートカットが残る。`open-panel` の振る舞いはこの change の spec が持つので、ここで実装する。`sidePanel.open()` はユーザー操作の扱いが続いている間しか成功しないため、前に await を置けない（出典: SPEC.md『QR範囲選択による取り込み > 処理手順』1）
- `setPanelBehavior` を `onInstalled` の中ではなく起動ごとに呼ぶのは、冪等で軽く、更新やプロファイル移行の後でも確実に設定された状態にするため
- 代替案: `setPanelBehavior` だけにして、`open-panel` の処理は `05-add-qr-region-capture` に任せる。05 の範囲は QR 取り込みであり、パネルを開くだけのショートカットまで負わせると境界がぼやけるため採らない
- 状態はグローバル変数に持たない（出典: SPEC.md『ディレクトリ構成と manifest > background.ts の骨格』）。この change の時点では保持すべき状態はない

### D8. サイドパネルは拡張名だけを出す仮の画面にする

`entrypoints/sidepanel/index.html` と `main.tsx` を置き、React のルートに拡張名だけを描画する。`<html lang="ja">` とする。

- 理由: 中身が完全に空だと、開いたのか読み込みに失敗したのかを目視で区別できない
- 代替案: 何も描画しない。上記の理由で採らない

### D9. 伏字化は純粋関数とロガーに分け、`console` の直接利用を lint で禁止する

- `src/core/redact.ts`（純粋関数）: 任意の値を受け取り、伏字化したコピーを返す。規則は spec のシナリオに対応させる
  - 文字列: `otpauth://` から空白や引用符の手前までを URI 全体として伏字にする。英大文字と `2`〜`7` が16文字以上続く部分（末尾の `=` を含む）を伏字にする。前後を数字以外で区切られた6〜8桁の数字列を伏字にする
  - オブジェクト: キー名から秘密を表すものを判定し、値を内容にかかわらず伏字にする。対象は、名前に `secret`、`password`、`passphrase`、`otpauth`、`uri`、`dek`、`kek` を含むもの、および `code` または `key` で終わるもの（大文字小文字は区別しない）とする。それ以外のキーは再帰的に処理する
  - `Error`: `message` と `stack` を文字列として伏字にし、`cause` もたどる
  - `ArrayBuffer`、型付き配列、`CryptoKey` は鍵素材とみなし、中身を出さずに種類だけを残す
  - 循環参照と深すぎる入れ子は打ち切る
- `src/logging/logger.ts`: `debug`、`info`、`warn`、`error` を持ち、すべての引数を `redact` に通してから `console` に渡す。本番ビルドでは `debug` と `info` を出さない
- ESLint の `no-console` をリポジトリ全体で error にし、ロガーのファイルだけを例外にする。これで後続の change のログ出力もロガー経由に揃う
- サイドパネルとサービスワーカーで `error` と `unhandledrejection` のイベントを受け、既定のコンソール出力を止めた上でロガーから出し直す
- エラーメッセージの規則: 拡張が投げるエラーには失敗の種類（`reason` など）だけを持たせ、入力値を埋め込まない。標準 API が投げた例外のメッセージに入力値が含まれうる箇所（URI や Base32 の解析など）では、捕捉して種類だけのエラーに変換する。この規則を実際の処理に当てはめるのは、秘密を扱う処理を作る各 change の役目とする
- 理由: パターンでの伏字化は取りこぼしと過剰な伏字化の両方が起きうる。キー名による判定を主にし、パターンを補助にすることで、構造化して渡したデータは確実に伏せ、文字列に紛れたものも多くを拾える。伏字化を純粋関数にしておけば、`src/core/` の単体テストで網羅的に検証できる（出典: SPEC.md『セキュリティ設計 > 実装上の規則』）
- 代替案: ロガーを作らず、「秘密を渡さない」というコーディング規則とレビューだけで守る。後続の8つの change が並行して書かれるため、規則だけでは漏れを防げないので採らない

### D10. lint で境界を強制する

ESLint は flat config に typescript-eslint と React Hooks のルールを加え、Prettier と競合するルールを切る。そのうえで次を設定する。

| 対象 | ルール | 禁止するもの |
| --- | --- | --- |
| `src/core/**` | `no-restricted-imports` | `react`、`react-dom`、`react/*`、`wxt`、`wxt/*`、`#imports`、`@wxt-dev/*` |
| `src/core/**` | `no-restricted-globals` | `chrome`、`browser`、`window`、`document` |
| 全体 | `no-restricted-properties` / `no-restricted-syntax` | `chrome.storage.sync`、`navigator.sendBeacon` |
| 全体 | `no-restricted-globals` | `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource` |
| 全体（ロガーを除く） | `no-console` | `console` の直接利用 |

- 理由: `src/core/` の純粋性は SPEC.md『ディレクトリ構成と manifest』の要求。`import` を伴わないグローバル参照は `no-restricted-imports` では捕まらないため、グローバルも禁止する。ネットワーク API を全体で禁止するのは、CSP が守るのは拡張ページとサービスワーカーだけで、コンテンツスクリプトには及ばないため
- 代替案: CSP だけに頼る。コンテンツスクリプトが守られないため採らない
- 本当に必要になった場合は、該当行に理由を書いた `eslint-disable` を置き、レビューで判断する

### D11. TypeScript・Prettier・Vitest の構成

- TypeScript: WXT が生成する `.wxt/tsconfig.json` を継承し、`strict: true` に加えて `noUncheckedIndexedAccess: true` を有効にする
- スクリプト: `dev`、`build`、`typecheck`（`tsc --noEmit`）、`lint`、`format`、`test`（Vitest の単体テスト）、`test:manifest`（ビルド成果物の検査、D12）を用意する。`postinstall` で `wxt prepare` を実行して型定義を生成する
- Vitest: WXT の Vitest プラグインを使って WXT の環境変数や別名を解決する。単体テストは `tests/unit/` に置く（出典: SPEC.md『テスト計画 > 単体テスト(Vitest)』）
- 理由: `noUncheckedIndexedAccess` は、後続の Base32 やツリー操作で配列の範囲外アクセスを型で検出するのに役立つ
- 代替案: `strict` だけにする。添字アクセスの多いコアロジックで見落としが増えるため採らない

### D12. ビルド成果物の manifest と HTML を自動で検査する

`pnpm build` の後に実行するテストを単体テストとは分けて用意し（`pnpm test:manifest`）、生成された manifest と HTML を検査する。

- manifest: `manifest_version`、`minimum_chrome_version`、`permissions` の完全一致、`tabs` がないこと、`optional_host_permissions` が `<all_urls>` だけであること、`host_permissions` と `content_scripts` がないこと、`action.default_popup` がないこと、CSP の完全一致、コマンド2件の既定キー
- HTML と CSS: 外部オリジンを参照する `script`、`link`、`img` 要素や、CSS の `@import` と `url()` がないこと。`src` のないインラインの `script` がないこと
- 理由: spec の多くは manifest の内容で判定できる。目視確認だけだと、依存の更新や設定変更で崩れたときに気づけない
- 代替案: manifest を組み立てる関数を切り出して単体テストする。WXT がエントリポイントから足す項目（`content_scripts`、`side_panel` など）を検査できないため採らない

### D13. 依存はロックファイルと正確なバージョンで固定する

`pnpm-lock.yaml` をコミットし、依存の導入は `pnpm install --frozen-lockfile` で行う。`package.json` の依存は範囲指定ではなく正確なバージョンで書き、`packageManager` で pnpm のバージョンを固定する。Node は SPEC.md の前提（Node 20 以降で `crypto.subtle` を使う）に合わせて `engines` に書く。

- 理由: SPEC.md『セキュリティ設計 > 実装上の規則』の「依存パッケージはロックファイルで固定し、追加時はレビューする」を、手順ではなく設定で担保する
- 代替案: ロックファイルだけで固定し、`package.json` は範囲指定のままにする。`pnpm add` のたびに意図しない範囲で解決されうるため採らない

## Risks / Trade-offs

- [CSP `connect-src 'none'` が WXT の本番ビルドやサービスワーカーで想定どおりに動かない] → 実装の最初に検証スパイクを行う（tasks.md の 1）。確かめる点は、(1) 本番ビルドのサイドパネルとサービスワーカーが CSP 違反を出さずに起動すること、(2) 両方の DevTools から外部オリジンへの `fetch` が CSP 違反で失敗すること、(3) 生成された HTML にインラインスクリプトがないこと、(4) `chrome.runtime` のメッセージングが影響を受けないこと。動かない箇所があれば、その箇所に限って `'self'` を許可し（出典: SPEC.md『要検証事項と将来拡張』）、spec の CSP 文字列も合わせて改める。結果は本書のこの項に追記する
  - 検証結果（WXT 0.21.5、Chrome for Testing 159、macOS）: 一時プロファイルに本番ビルドを展開して読み込み、DevTools Protocol で確認した。起動時の CSP 違反は両コンテキストで 0 件。サイドパネルには React の描画があり、生成 HTML の script は外部ファイル参照のみ。両方で外部への fetch と WebSocket は `connect-src` 違反で遮断された。`chrome.runtime.sendMessage` の応答が届き、data URL と blob URL の画像はどちらも 20×20 で表示された。`command === 'build'` で本番用 CSP を付与でき、開発サーバー側では WXT の開発用 CSP になった。よって `connect-src 'none'` を維持する。
- [`connect-src 'none'` の下では、自分の拡張内のファイルを `fetch` で読むこともできない] → 後続の change で必要になった場合だけ `connect-src 'self'` を検討する。現時点で想定する依存（jsQR、qrcode-generator）は JavaScript だけで完結するので問題にならない見込み
- [CSP はコンテンツスクリプトを守らない] → D10 の lint でネットワーク API の利用を全体で禁止する
- [パターンによる伏字化の取りこぼし（小文字や空白区切りの Base32 など）と、過剰な伏字化（PBKDF2 の反復回数 600000 などの6桁の数値）] → キー名による判定を主にする。過剰な伏字化は安全側の失敗として受け入れる
- [ブラウザが未捕捉の例外を、伏字化より前にコンソールへ出す] → D9 のグローバルハンドラで既定の出力を止める。止められない経路（構文エラーなど）は、秘密を扱う処理で例外を捕捉して変換する規則で補う
- [既定キー Alt+Shift+O が他の拡張と衝突すると、Chrome はキーを割り当てない] → ユーザーは `chrome://extensions/shortcuts` で設定できる。案内は `08-polish-v1-release` の README で行う
- [`sidePanel.open()` の前に await が入ると、ユーザー操作の扱いが切れて失敗する] → ハンドラの先頭で同期的に呼び、その旨をコードのコメントに残す。手動確認でショートカットからの起動を必ず試す
- [pnpm 10 以降は依存のビルドスクリプト（esbuild など）を既定で実行しない] → 必要なパッケージだけをビルドスクリプトの許可リストに入れ、ロックファイルと一緒にコミットする
- [未使用の権限を v1 完成前から宣言している] → 配布は v1 完成後なので利用者への影響はない。権限は spec と manifest 検査で固定し、増減は extension-shell の変更として扱う

## Assumptions

SPEC.md に書かれていない細部について、次のように仮定した。

- プロジェクトはリポジトリ直下に置く（D1）
- WXT の自動インポートは無効にする（D3）
- CSP はモードではなくビルドコマンドで判定し、E2E 用ビルドにも入れる。spec の「本番ビルド」は配布用のモード `production` のビルドに限る（D5）
- Phase 0 のサービスワーカーに `open-panel` のハンドラを加える。SPEC.md の「`setPanelBehavior` だけの background」からの追加である（D7）
- サイドパネルの仮画面には拡張名を出す（D8）
- 伏字化の対象にマスターパスワードと鍵素材を加える。SPEC.md はシークレット、コード、otpauth URI だけを挙げているが、同等以上に機密であるため（D9）
- 伏字化の規則（Base32 は16文字以上、コードは6〜8桁、キー名の一覧）と、本番ビルドで `debug` と `info` を出さないこと（D9）
- ロガーの置き場所は `src/core/redact.ts` と `src/logging/logger.ts`。SPEC.md のディレクトリ構成にはロガーがない（D9）
- lint でネットワーク API と同期ストレージを全体で禁止する（D10）
- `noUncheckedIndexedAccess` を有効にする（D11）
- manifest の検査を `pnpm test:manifest` として単体テストと分ける（D12）
- 依存は正確なバージョンで書き、`packageManager` で pnpm を固定する（D13）
- アイコンは WXT テンプレートの既定のものを仮に使い、`08-polish-v1-release` で差し替える

## Open Questions

- 拡張の正式名称。SPEC.md では仮に「TOTP Tree」としている。名称は spec に含めていないので、後から決めても spec・方針・タスクは変わらない
