# TOTP階層管理Chrome拡張 設計・実装指示書

Dec 11, 2026 · @norris

## 概要とスコープ

TOTPを「サービス > 環境 > ロール」の階層で整理し、画面上のQRコードを範囲選択するだけで登録できるChrome拡張(Manifest V3)を作る。v1はサイドパネルUI・マスターパスワードによる暗号化・ローカル保存に絞る。

既存のAuthenticator系拡張は1面のフラットな一覧で、自社サービスの本番/ステージング × ロール別アカウントが増えると目当てのコードを探せなくなる。本拡張は「ドリルダウンで辿る」「検索で一発で出す」の2経路で目的のコードに到達させる。

### v1でやること

- QR取り込み: 表示中タブのQRコードをマウスドラッグで囲んで読み取る
- 手動取り込み: `otpauth://` URI または Base32 シークレットの貼り付け(補助としてQR画像の貼り付け/ドロップ、otpauth URI一覧テキストの一括取り込みも受け付ける)
- QRエクスポート: エントリをQRコードとして再表示し、スマホの認証アプリへ移せるようにする。フォルダ単位の連続表示と、紙バックアップ用の印刷シートも用意する
- 階層管理: フォルダは最大3段までネスト可能、エントリはどの段にも置ける。推奨は「サービス(フォルダ) > 環境(フォルダ) > ロール(エントリ)」の3階層
- 利用: ドリルダウン一覧と横断インクリメンタル検索、行クリックでコードをクリップボードへコピー
- 編集: フォルダ/エントリの作成・名前変更・削除(ゴミ箱経由)・並べ替え・別階層への移動、フォルダ化(階層の追加)と解除(階層の削除)
- 保護: マスターパスワードでボールト全体をAES-GCM暗号化、自動ロック
- バックアップ: 暗号化JSONのエクスポート/インポート

### v1でやらないこと

- HOTP(カウンタ方式)、Steam Guard等の独自形式
- クラウド同期・チーム共有(`chrome.storage.sync` は使わない)
- ログインフォームへのコード自動入力
- Google Authenticatorの移行形式(`otpauth-migration://`)の取り込みと、複数件を1つのQRにまとめる書き出し → v1.1候補

### 設計原則

1. シークレットは暗号化した状態でのみ永続化し、外部へ一切通信しない(CSPで `connect-src 'none'`)
2. 実行時依存ライブラリは最小限(QRデコーダとDnD程度)。TOTPとBase32は自前実装し、RFCのテストベクタで検証する
3. 誤コピー防止を重視する。本番環境は色で警告し、コピー時に「どのコードをコピーしたか」をパス付きで明示する

## 全体アーキテクチャと技術スタック

メインUIはポップアップではなくサイドパネルに置き、復号済みデータを扱うのはサイドパネルだけに限定する。サービスワーカーは起動とキャプチャの中継、コンテンツスクリプトは範囲選択オーバーレイだけを担い、シークレットに触れない。

&#91;embedded content: 構成図 · 4つの実行コンテキストと2つのストレージ\]

矢印は拡張内のメッセージとストレージアクセスの向き。ページ側のオーバーレイとサービスワーカーはシークレットに一切触れない。

サイドパネルを選ぶ理由は2つある。ポップアップはページをクリックした瞬間に閉じるため、ページ上でQRを囲む操作と両立しない。サイドパネルは[タブを移動しても開いたまま](https://developer.chrome.com/docs/extensions/reference/sidePanel/?authuser=3)にできるので、ログイン作業の横に常駐させてコードをコピーする使い方にも合う。

### 実行コンテキストの責務

| コンテキスト | 役割 | シークレット |
| --- | --- | --- |
| サイドパネル(React) | メインUI、ボールトの復号・暗号化・保存、TOTP計算、QRデコード、取り込み・編集・QR書き出し | 扱う(メモリ上のみ) |
| サービスワーカー | ショートカットと右クリックメニューの受付、サイドパネルを開く、オーバーレイ注入、`captureVisibleTab`、自動ロックのタイマー | 扱わない |
| コンテンツスクリプト `qr-overlay` | ページ上の範囲選択オーバーレイ(Shadow DOM)、選択矩形をサービスワーカーへ送る | 扱わない |
| 印刷ページ `print.html` | QR書き出しの印刷用シート。サイドパネルから一度だけ受け取ったURIを描画し、印刷後に破棄 | 表示中のみ扱う |
| オフスクリーン文書(任意) | コピー後のクリップボード自動消去 | 扱わない |

### ストレージ

| 保存先 | 中身 |
| --- | --- |
| `chrome.storage.local` | 暗号化ボールト(KDFパラメータ、ラップ済みデータ鍵、暗号文)と非機密の設定 |
| `chrome.storage.session` | ロック解除中のデータ鍵。メモリ上のみでブラウザ終了時に消える。既定のアクセスレベルのままにし、コンテンツスクリプトからは読めないようにする |

### 技術スタック

| 領域 | 採用 | 理由 |
| --- | --- | --- |
| ビルド | [WXT](https://wxt.dev/entrypoints/sidepanel) + Vite + TypeScript(strict) | MV3のmanifest生成、サイドパネルとコンテンツスクリプトのエントリポイントを標準サポート |
| UI | React 19 + CSS Modules(CSS変数でライト/ダーク対応) | 実行時依存を増やさない |
| 状態管理 | Zustand + React の `useSyncExternalStore` | React 外（メッセージ受信やストレージ変更）からもストアを更新できる |
| DnD | @dnd-kit/core + @dnd-kit/sortable | 同一階層の並べ替えと、フォルダ行・パンくずへのドロップの両方を実装できる |
| QR読み取り | BarcodeDetector → jsQR にフォールバック | BarcodeDetectorは[ChromeOSとmacOSのみ対応](https://chromium.googlesource.com/external/github.com/mdn/browser-compat-data/+/HEAD/api/BarcodeDetector.json)のため、Windows/Linux用にjsQRを同梱 |
| QR生成 | qrcode-generator | 依存ゼロ、SVG出力でき印刷にも使える |
| 暗号・TOTP | Web Crypto API(PBKDF2・AES-GCM・HMAC)+ 自前実装 | 依存ゼロ。RFCのテストベクタで検証 |
| テスト | Vitest + fast-check、Playwright | 純粋ロジックの単体テストと拡張を読み込んだE2E |
| パッケージ管理 | pnpm |  |

`minimum_chrome_version` は `116` とする。サイドパネルをプログラムから開く[`sidePanel.open()` が Chrome 116 で追加](https://developer.chrome.com/docs/extensions/reference/api/sidePanel.md.txt)されたため。

## データモデル

階層は「フォルダ」と「エントリ(TOTP 1件)」の2種類のノードからなる汎用ツリーで表し、深さは定数で制限する。3階層を型で固定しないのは、環境を持たないサービス(サービス直下にロール)や、ロールの下に複数アカウントがある構成も同じ仕組みで扱えるようにするため。

### 型定義(`src/core/types.ts`)

```ts
export type NodeId = string; // crypto.randomUUID()
export const ROOT_ID = 'root';
export const MAX_FOLDER_DEPTH = 3; // ルート直下のフォルダを深さ1とする

export type Algorithm = 'SHA1' | 'SHA256' | 'SHA512';
export type EnvTag = 'prod' | 'stg' | 'dev' | 'other';

export interface OtpParams {
  secret: string;       // Base32。大文字化し、空白と '=' を除去して保存
  algorithm: Algorithm; // 既定 'SHA1'
  digits: 6 | 7 | 8;    // 既定 6
  period: number;       // 秒。既定 30
}

interface BaseNode {
  id: NodeId;
  parentId: NodeId | null; // ルートのみ null
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;      // ゴミ箱に入れた時刻
  deletedFrom?: NodeId;    // 復元先(削除時の親)
}

export interface FolderNode extends BaseNode {
  kind: 'folder';
  children: NodeId[]; // 表示順そのもの
  envTag?: EnvTag;    // 子孫に継承して表示する
}

export interface EntryNode extends BaseNode {
  kind: 'entry';
  otp: OtpParams;
  issuer?: string;
  account?: string;
  note?: string;
  sourceOrigin?: string; // QRを読み取ったページのオリジン
  lastUsedAt?: number;   // 「最近使った」の並び順に使う
}

export type TreeNode = FolderNode | EntryNode;

export interface Vault {
  schemaVersion: 1;
  nodes: Record<NodeId, TreeNode>; // ROOT_ID のフォルダを必ず含む
}
```

### ツリーの不変条件

`src/core/tree.ts` のすべての操作は、結果がこの条件を満たすことを保証する。違反する操作はエラーを返し、ボールトを変更しない。

1. ゴミ箱にないノード(ルート以外)は、ちょうど1つの親フォルダの `children` に含まれ、その親と `parentId` が一致する
2. 循環がない
3. フォルダの深さは `MAX_FOLDER_DEPTH` 以下。エントリはどの深さのフォルダにも置ける(最大で深さ4)
4. エントリは子を持たない
5. ゴミ箱のノードはどの `children` にも含まれない。フォルダをゴミ箱に入れた場合、配下は `children` ごと保持する

同じ親の中での名前の重複は禁止しない。作成・移動時にUIで警告だけ出す。

### 階層ラベルと環境タグ

- 設定 `levelLabels`(既定 `["サービス", "環境", "ロール"]`)を、深さに応じた入力欄のプレースホルダと取り込みダイアログの項目名に使う
- 環境タグはフォルダに付け、子孫は最も近い祖先のタグを継承して表示する
- フォルダ作成時に名前からタグを提案する。`prod|production|prd|本番` → prod、`stg|staging|stage|qa|uat|検証` → stg、`dev|develop|local|test|sandbox|開発` → dev

### 永続化形式(`chrome.storage.local`)

```jsonc
// key: "vault"
{
  "format": "totp-tree-vault",
  "version": 1,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64 16B>" },
  "wrappedKey": { "iv": "<base64 12B>", "ct": "<base64>" }, // データ鍵をパスワード由来鍵でAES-GCM暗号化
  "data": { "iv": "<base64 12B>", "ct": "<base64>" },       // Vault JSON をデータ鍵でAES-GCM暗号化
  "rev": 42,                // 書き込みごとに+1。複数ウィンドウ間の競合検知に使う
  "updatedAt": 1765400000000
}

// key: "settings"(平文。ロック中も読む必要があるため)
{
  "autoLockMinutes": 15,
  "lockOnScreenLock": true,
  "clipboardClearSeconds": 0,        // 0 = 無効
  "showNextCodeWithinSeconds": 5,
  "levelLabels": ["サービス", "環境", "ロール"]
}
```

AES-GCMの `additionalData` には用途別の固定文字列(`totp-tree:v1:key`、`totp-tree:v1:data`、バックアップ用の `totp-tree:v1:backup`)を渡し、暗号文の取り違えを防ぐ。IVは暗号化のたびに `crypto.getRandomValues` で新規生成する。

## セキュリティ設計

マスターパスワードから導出した鍵(KEK)でデータ鍵(DEK)を包む2段構成とし、ロック解除中だけDEKを `chrome.storage.session` に置く。外部への通信はCSPで遮断する。

### 鍵の構成と処理手順

1. 初回セットアップ: マスターパスワードを2回入力させる。8文字未満は不可、12文字以上を推奨表示
2. KEK = PBKDF2-HMAC-SHA256(パスワード, 16バイトのソルト, 600,000回)→ AES-GCM 256bit、`extractable: false`。回数は[OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)の推奨値
3. DEK = ランダムなAES-GCM 256bit鍵。KEKで暗号化して `wrappedKey` に保存
4. ロック解除: KEKを導出 → `wrappedKey` を復号(GCMの認証失敗 = パスワード誤り)→ Vaultを復号・検証 → DEKの生バイトを `chrome.storage.session` に保存 → サイドパネルのストアへ
5. パスワード変更: 新しいKEKでDEKを包み直すだけにする。Vault本体の再暗号化は不要
6. 反復回数は `vault.kdf` に保存する。ロック解除時に現在の既定値より低ければ、その場で包み直して引き上げる。新規の鍵のラップとバックアップの読み書きは1,000万回を上限とする。既存ボールトの読み込みは互換性のため従来の上限（`0xffffffff`）を維持する

PBKDF2の導出には環境により0.3〜1秒程度かかる想定なので、ロック解除ボタンにスピナーを出す。

### ロック条件

| トリガー | 動作 |
| --- | --- |
| 無操作が `autoLockMinutes`(既定15分)続く | 1分周期の `chrome.alarms` で最終操作時刻を判定。サイドパネルでの操作ごとに最終操作時刻を更新 |
| OSの画面ロック | `chrome.idle.onStateChanged` が `locked` になったら即ロック(`lockOnScreenLock`) |
| ブラウザ終了 | `storage.session` が消えるため、次回起動時は自動的にロック状態 |
| 手動 | ヘッダーの鍵ボタン |

ロック処理は、`storage.session` からDEKを削除 → `VAULT_LOCKED` をブロードキャスト → 各サイドパネルがメモリ上のVault・HMAC鍵キャッシュ・表示中のQRを破棄してロック画面へ戻る、の順で行う。

### 権限

| 権限 | 用途 |
| --- | --- |
| `sidePanel` | メインUI |
| `storage` | ボールトと設定 |
| `activeTab` | ショートカット/右クリックメニューから起動したときのキャプチャとオーバーレイ注入 |
| `scripting` | オーバーレイの注入 |
| `contextMenus` | 右クリック「この画面のQRコードを読み取る」 |
| `alarms`, `idle` | 自動ロック |
| `clipboardWrite` | コードのコピー |
| `offscreen` | コピー後のクリップボード自動消去(任意機能) |
| `optional_host_permissions: ["<all_urls>"]` | サイドパネルのボタンから読み取りを始める場合だけ、初回に許可を求める |

サイドパネル内のボタンクリックでは `activeTab` が付与されない([Chromium Extensionsグループでの議論](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/DET2SXCFnDg))。そのため既定はショートカットと右クリックメニューで起動し、ボタン経由は任意のホスト権限を許可した場合に有効にする。`tabs` 権限は要求しない。

### CSP

```json
"content_security_policy": {
  "extension_pages": "default-src 'self'; script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'"
}
```

- `build` コマンド時に適用する(開発サーバー起動時はWXTのHMRがWebSocketを使うため)
- `connect-src 'none'` では `fetch(dataUrl)` も通らない。キャプチャ画像のdataURL→Blob変換は `atob` で自前実装する

### 実装上の規則

- シークレット、コード、otpauth URIを `console` 出力やエラーメッセージに含めない。ロガーで伏字化する
- シークレットはDOMに常時描画しない。エントリ詳細の「表示」を押している間だけ出す
- QRエクスポートの前にマスターパスワードの再入力を求める
- コンテンツスクリプトにはシークレットを一切渡さない
- リモートコード・CDNは使わない。依存パッケージはロックファイルで固定し、追加時はレビューする

### 前提とするリスク

TOTPをパスワードと同じブラウザに置くと、ブラウザのプロファイルが侵害されたときに2要素が実質1要素になる。本拡張はこれを利便性とのトレードオフとして受け入れる。AWSのルートユーザーや本番の管理者アカウントなど最重要のものは、QRエクスポートでスマホの認証アプリにも残す運用を推奨する。

## QR範囲選択による取り込み

ページ上のオーバーレイで矩形を選ばせ、オーバーレイを消してから `captureVisibleTab` で表示領域を撮り、サイドパネル側で切り抜いてデコードする。ページのDOMからQR画像を探す方式は、クロスオリジン画像やcanvas描画のQRに対応できないため採らない。

&#91;embedded content: シーケンス図 · ショートカット起動から取り込みダイアログまで\]

サイドパネルは最初に開いておくので、結果は常にサイドパネルで受け取れる。ページとサービスワーカーが扱うのは矩形と画像だけで、シークレットはデコード後に初めて現れる。

### 起動経路

| 経路 | 権限 | 備考 |
| --- | --- | --- |
| ショートカット `start-qr-capture`(既定 Alt+Shift+Q) | `activeTab` | 推奨経路。`chrome://extensions/shortcuts` で変更可 |
| 右クリックメニュー「この画面のQRコードを読み取る」 | `activeTab` |  |
| サイドパネルの「QRを読み取る」ボタン | 任意の `<all_urls>` | 未許可なら `chrome.permissions.request` を呼ぶ。拒否されたらショートカットを案内 |

### 処理手順

1. サービスワーカーがコマンドまたはメニューのクリックを受け取ったら、**await を挟まずに最初に** `chrome.sidePanel.open({ windowId: tab.windowId })` を呼ぶ。await の後ではユーザー操作扱いが切れて失敗する([事例](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/rhReJ0n9qkQ))
2. 続けて `chrome.scripting.executeScript({ target: { tabId }, files: [<qr-overlayのバンドル>] })` でオーバーレイを注入する。注入できないページ(`chrome://`、Chromeウェブストア、PDFビューアなど)では `QR_CAPTURE_FAILED { reason: 'restricted' }` をサイドパネルへ送り、「このページでは範囲選択できません。スクリーンショットを貼り付けてください」と案内する
3. オーバーレイ(コンテンツスクリプト)の仕様
   - Shadow DOM(closed)のホスト要素を `position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair` で置く
   - 画面全体を半透明で暗くし、ドラッグ中の矩形だけ明るく見せる(矩形要素の `box-shadow: 0 0 0 100vmax rgba(0,0,0,.45)`)
   - 画面下部に「ドラッグでQRコードを囲む / Escでキャンセル」、矩形の横にサイズを表示
   - `pointerdown` / `pointermove` / `pointerup` と `setPointerCapture` で矩形を取る。20×20 CSS px 未満は無視して選び直させる
   - Esc か右クリックでキャンセルし、`QR_CAPTURE_CANCELLED` を送る
   - 二重注入に備え、既にホスト要素があれば再利用する
4. `pointerup` で矩形(ビューポート基準のCSS px)とビューポートサイズを確定し、オーバーレイをDOMから外す。`requestAnimationFrame` を2回待って再描画を済ませてから `QR_REGION_SELECTED` を送る。オーバーレイが写り込むのを防ぐため
5. サービスワーカーは `chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' })` で撮影し、`QR_CAPTURED` として画像・矩形・ビューポート・`sender.origin` をサイドパネルへ送る
6. サイドパネルでデコードする
   - dataURL を `atob` で Blob にし、`createImageBitmap` で読み込む
   - 倍率 = 画像の幅 ÷ `viewport.w` とする。これでデバイスピクセル比とページズームの両方を吸収できる
   - 矩形に8 CSS pxの余白を足して切り抜き(画像端でクリップ)、`OffscreenCanvas` で `ImageData` を得る
   - デコード順: `BarcodeDetector`(使える環境のみ)→ jsQR(`inversionAttempts: 'attemptBoth'`)→ 2倍に拡大して jsQR を再試行
   - 複数のQRが見つかったら `otpauth://` で始まるものを採用する
   - デコード後は画像・Bitmap への参照を即座に捨てる
7. 結果の扱い
   - `otpauth://totp/` なら解析して取り込みダイアログへ。ロック中ならメモリに保持し、ロック解除後にダイアログを出す
   - `otpauth://hotp/` は「HOTPは未対応です」
   - QRが見つからない場合は「QRコードを検出できませんでした。少し広めに囲ってください」
   - TOTP以外のQR(URLなど)は「TOTP用のQRコードではありません」と出し、内容は先頭30文字までに切って表示する
8. 読み取り待ちの間、サイドパネルには「ページ上でQRコードを囲んでください」と「キャンセル」ボタンを出す。キャンセルは `CANCEL_QR_CAPTURE` でオーバーレイを外させる

### メッセージ定義(`src/messaging/types.ts`)

```ts
export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

export type Msg =
  | { type: 'START_QR_CAPTURE' }                                // サイドパネル → SW
  | { type: 'CANCEL_QR_CAPTURE' }                               // サイドパネル → SW → コンテンツ
  | { type: 'QR_REGION_SELECTED'; rect: Rect; viewport: Size }  // コンテンツ → SW
  | { type: 'QR_CAPTURE_CANCELLED' }                            // コンテンツ → SW → サイドパネル
  | { type: 'QR_CAPTURED'; imageDataUrl: string; rect: Rect; viewport: Size;
      source: { origin?: string; title?: string } }             // SW → サイドパネル
  | { type: 'QR_CAPTURE_FAILED'; reason: 'restricted' | 'permission' | 'capture_error' }
  | { type: 'VAULT_LOCKED' }                                    // SW → 全サイドパネル
  | { type: 'ACTIVITY' }                                        // サイドパネル → SW(自動ロック用)
  | { type: 'GET_PRINT_JOB'; jobId: string };                   // 印刷ページ → サイドパネル
```

すべての受信側で `type` による網羅チェック(`never` への代入)を行い、`sender.id === chrome.runtime.id` でない送信元は無視する。

## 手動入力・一括取り込み・QRエクスポート

QR読み取り・手動入力・画像貼り付けの3経路は、どれも同じ「取り込みダイアログ」に合流させる。QRエクスポートは取り込みの逆向きで、エントリを otpauth URI に戻してQRとして表示・印刷する。

### 手動入力

サイドパネルの「追加」→「手動で追加」で、1つの入力欄に貼り付けられた内容を自動判別する。

| 入力 | 判定 | 処理 |
| --- | --- | --- |
| `otpauth://totp/...` 1行 | URI | 解析して取り込みダイアログへ |
| `otpauth://` が複数行 | 一括 | 一括取り込み画面へ |
| 上記以外 | Base32シークレット | 空白・ハイフン・`=` を除去して大文字化。RFC 4648 の文字以外を含めばエラー。16文字(80bit)未満は「短すぎる可能性があります」と警告だけ出す。アルゴリズム等は既定値(SHA1 / 6桁 / 30秒)で、詳細欄で変更可 |

### 画像の貼り付け・ドロップ

範囲選択できないページや、スマホで撮った画面のための補助経路。サイドパネル上での `paste` イベント(クリップボードの `image/*`)と、画像ファイルのドロップを受け付ける。デコードはQR範囲選択と同じ関数を使い、切り抜きはせず画像全体を対象にする。

### 一括取り込み

1行に1つの otpauth URI を並べたテキストを受け付ける。今使っている Authenticator 拡張の暗号化なしバックアップは[この形式](https://authenticator.cc/docs/en/otp-backup-developer)なので、既存の登録をそのまま移行できる。

1. テキストの貼り付けか `.txt` ファイルの選択で読み込む
2. プレビュー表を出す(issuer、account、状態 = 取り込み可 / 重複 / エラー)。エラー行は理由を表示し、シークレットは表示しない
3. 取り込み先は既定でルート直下の新規フォルダ「インポート 2026-12-11」。「issuerごとにサービスフォルダを作る」(既定ON)では、issuer と同名の既存フォルダ(大文字小文字・空白を無視して比較)があればそこへ、なければ新規作成する
4. 取り込み後は階層編集(移動・フォルダ化)で整理してもらう

### 取り込みダイアログ

| 項目 | 初期値の決め方(上から優先) |
| --- | --- |
| サービス(深さ1のフォルダ) | ① 読み取り開始時にドリルダウンで開いていた場所 ② issuer と一致する既存フォルダ ③ issuer を新規フォルダ名として提案 |
| 環境(深さ2のフォルダ、省略可) | ① 開いていた場所 ② 読み取り元ページのホスト名に `stg` `staging` `dev` `local` などが含まれれば、それに一致する既存フォルダか新規名の提案 ③ なし |
| ロール(エントリ名) | account。空なら `levelLabels[2]` をプレースホルダにして入力必須 |
| 詳細(折りたたみ) | issuer、account、アルゴリズム、桁数、周期、メモ |

- サービスと環境はコンボボックス(既存から選ぶか新規入力)。より深い場所に置きたいときは「その他の場所…」でフォルダ選択ダイアログを開く
- ダイアログ上部に現在のコードと残り秒数を表示し、サイト側の確認欄にそのまま入力して照合できるようにする
- 同じシークレットが登録済みなら「既に『サービスA / prod / admin』として登録済みです」と警告し、「両方残す」「既存を開く」「キャンセル」を選ばせる
- 保存後は保存先フォルダを開き、新しいエントリを2秒間ハイライトする

### QRエクスポート

エントリを otpauth URI に戻し、qrcode-generator でSVGのQRコードとして描画する。誤り訂正レベルは M、周囲の余白は4モジュール。表示前に必ずマスターパスワードを再入力させる。

書き出すURIは `otpauth://totp/{issuer}:{account}?secret=…&issuer=…&algorithm=…&digits=…&period=…`(issuer と account は `encodeURIComponent`)とする。ラベルの初期値は次のとおりで、書き出しダイアログ上で編集できる(編集内容は書き出したQRにだけ反映し、ボールトは変えない)。

- issuer: エントリの issuer。なければサービスフォルダの名前
- account: エントリの account。なければサービスより下のパス(例: `prod / admin`)
- スマホ側で環境を区別しやすいよう「account の先頭に環境名を付ける」チェックボックスを用意する
- SHA1 / 6桁 / 30秒 以外のエントリでは「一部の認証アプリはこの設定に対応していません」と注記する

| モード | 起動 | 内容 |
| --- | --- | --- |
| 1件表示 | エントリのメニュー「QRコードで書き出し」 | モーダルにQRとパスを表示。「URIをコピー」「PNGで保存」(平文のシークレットを含むファイルになる旨を確認してから `<a download>` で保存)。60秒で自動的に閉じる |
| 連続表示 | フォルダのメニュー「配下をQRで書き出し」→「1件ずつ表示」 | 大きなQRを1件ずつ表示し、「3 / 12」と前へ/次へ(←→キー)で送る。スマホで順に読み取る用 |
| 印刷用シート | 同上 →「印刷用シート」 | 拡張のタブ `print.html` を開き、A4に3列×4行でQRとパス・issuer・account・書き出し日時を並べて `window.print()`。上部に「このシートは秘密情報です。保管場所に注意してください」と印字する |

印刷ページへのデータ受け渡しは、サイドパネルが `jobId` をクエリに付けてタブを開き、印刷ページが `GET_PRINT_JOB` で一度だけ受け取る方式にする。サイドパネルは渡した時点でジョブを破棄する。印刷ページは `afterprint` か5分経過でDOMを消して「このタブを閉じてください」と表示する。ロック(`VAULT_LOCKED`)を受けたら、どのモードでも表示中のQRを即座に破棄する。

## UI設計(ドリルダウン・検索・コピー)

サイドパネルは「パンくず付きのドリルダウン一覧」を基本画面とし、検索欄に文字を入れた瞬間に全階層を横断した結果へ切り替える。エントリ行はどこをクリックしてもコードがコピーされる。想定幅は 320〜600 px。

&#91;embedded content: 画面モック · ホームと環境レベルの一覧\]

左端の赤い縦線は prod タグの継承表示。残り5秒以下のコードはリングが赤くなり、下に次のコードが出る。検索結果も同じ行の形で、名前の上にパスを出す。

### 画面一覧

| 画面 | 内容 |
| --- | --- |
| セットアップ | 初回のみ。マスターパスワード設定と「忘れると復旧できない、バックアップを推奨」の説明 |
| ロック | パスワード入力のみ。QRを読み取り済みなら「ロック解除すると登録を続けます」を上部に表示 |
| ブラウズ(メイン) | ヘッダー + ドリルダウン一覧。ホームの最上部に「最近使った」(最大5件、パス付き) |
| 検索結果 | 検索欄が空でない間、一覧を置き換える |
| モーダル | 取り込みダイアログ、移動先の選択、QR書き出し、エントリ詳細の編集 |
| ゴミ箱・設定・バックアップ | ヘッダーのメニューから開く |

### ヘッダー

- 1段目: 戻るボタン、パンくず(「ホーム / サービスA / prod」。各要素をクリックするとその階層へ)、右端にロックボタン
- 2段目: 検索欄、「QRを読み取る」「追加」「編集モード」「メニュー」のアイコンボタン
- パンくずが幅に収まらないときは中間を「…」に縮める

### 一覧の行

- フォルダ行: 名前、環境タグのバッジ(prod = 赤、stg = 黄、dev = 緑、other = 灰)、配下のエントリ数、右端に「>」。クリックで1階層下へ
- エントリ行: 1行目に名前(ロール)、2行目に account と issuer。右側にコード(等幅、`font-variant-numeric: tabular-nums`、6桁は3+3、8桁は4+4で区切る)と残り時間のリング
- 残りが `showNextCodeWithinSeconds`(既定5秒)以下になるとリングを赤くし、下に次のコードを小さく出す。次のコード部分をクリックすると次のコードをコピーする
- 継承した環境タグが prod のエントリは、行の左端に赤い縦線を引く

### コピー

- `navigator.clipboard.writeText` でコピーし、画面下部に2秒間「コピーしました: サービスA / prod / admin」を出す。トーストの色は環境タグに合わせる
- `lastUsedAt` を更新する。保存は5秒のデバウンスでまとめて行う
- `clipboardClearSeconds` が0より大きいときは、コードまたはURIの最後のコピーから指定秒後にオフスクリーン文書経由でクリップボードを空にする。0秒（既定）では新たに予約せず、既存の予約も取り消さない。消去までに別の内容をコピーしていても消える

### 検索

- 対象は全エントリ。「祖先フォルダ名 + エントリ名 + account + issuer」を小文字化して連結した文字列に対し、空白区切りのすべての語を含むものを結果にする(AND検索)。例:「a pr adm」→「サービスA / prod / admin」
- 結果行はエントリ行と同じ見た目で、名前の上にパス(サービス / 環境)を出し、一致箇所をハイライトする
- 並び順: エントリ名が前方一致 > それ以外。同順位は `lastUsedAt` の新しい順
- 検索結果が1件だけのときは Enter で即コピーできる

### キーボード操作

| キー | 動作 |
| --- | --- |
| `/` | 検索欄へフォーカス |
| ↑ ↓ | 行の選択を移動 |
| Enter / → | フォルダを開く / エントリのコードをコピー |
| Shift+Enter | 次のコードをコピー |
| Backspace / ←(検索欄が空のとき) | 1階層上へ |
| Esc | 検索をクリア / モーダルを閉じる |

### 描画とタイマー

- タイマーはアプリ全1本。次の1秒境界に合わせた `setTimeout` を繰り返す
- コードは画面に出ているエントリ分だけ計算し、(エントリID, カウンタ) をキーにメモ化する。HMAC用の `CryptoKey` もエントリごとにキャッシュし、ロック時に破棄する
- ライト/ダークは `prefers-color-scheme` に従う。行は `button` 要素とし、`aria-label` に「サービスA prod admin のコードをコピー」を入れる

## 階層構造の編集操作

編集モードをONにすると、ドリルダウン一覧のまま並べ替え・移動・階層の追加と削除ができる。別画面のツリーエディタは作らず、フォルダ行とパンくずをドロップ先にすることで階層をまたいだ移動を実現する。構造を変える操作にはすべて「元に戻す」を付け、削除はゴミ箱経由にする。

### 操作一覧

| 操作 | UI | `tree.ts` の関数 | 制約 |
| --- | --- | --- | --- |
| フォルダ作成 | 「追加」→「フォルダ」 | `createFolder(v, parentId, name, index?)` | 深さが3以下 |
| 名前変更 | 行メニュー、または編集モード中に行をダブルクリック | `rename(v, id, name)` | 空文字不可 |
| 並べ替え | ドラッグハンドル(同一階層)、Alt+↑↓ | `reorder(v, parentId, from, to)` | — |
| 別階層へ移動 | フォルダ行へドロップ(その中へ)、パンくずへドロップ(その階層へ)、メニュー「移動…」 | `move(v, ids, targetId, index?)` | 自分自身と子孫へは不可。移動後も深さ制約を満たすこと |
| フォルダ化(階層の追加) | 複数選択 →「新しいフォルダにまとめる」 | `wrapInNewFolder(v, ids, name)` | 同じ親の項目のみ。新フォルダは先頭項目の位置に入る |
| フォルダ解除(階層の削除) | フォルダのメニュー「フォルダを解除」 | `dissolveFolder(v, folderId)` | 中身をそのフォルダの位置に展開する |
| 環境タグ | フォルダのメニュー | `setEnvTag(v, folderId, tag?)` | フォルダのみ |
| エントリ詳細の編集 | エントリのメニュー「詳細を編集」 | `updateEntry(v, id, patch)` | シークレットを変える場合は確認を挟む |
| 削除 | 行メニュー、複数選択 →「削除」 | `trash(v, ids)` | 確認ダイアログに配下のエントリ数を表示 |
| 復元 / 完全削除 | ゴミ箱画面 | `restore` / `purge` / `emptyTrash` | 復元先がない、または深さ制約に反するときはルートへ |

関数はすべて純粋関数で、`Result<Vault, TreeError>` を返す。`TreeError` は `NOT_FOUND` `DEPTH_EXCEEDED` `CYCLE` `INVALID_TARGET` `NOT_SAME_PARENT` のいずれか。

よくある使い方の例: サービス直下にロールを並べていたが本番と検証を分けたくなったら、本番のロールを選んで「新しいフォルダにまとめる」で `prod` を作り、残りを `stg` にまとめる。逆に環境の区別が不要になったら「フォルダを解除」で一段浅くする。

### 複数選択

- 編集モードでは行頭にチェックボックスを出す。Shift+クリックで範囲選択
- 選択中は画面下部にアクションバー(移動… / まとめる / 削除)を出す
- 選択は同じ階層の中だけ。別の階層へ移ると解除する

### ドラッグ＆ドロップ(@dnd-kit)

- センサーは `PointerSensor`(6px動いてから開始)と `KeyboardSensor`
- ドロップ先は3種類: ① 同じ一覧内の挿入位置(並べ替え)、② フォルダ行の中央部分(その中の末尾へ移動)、③ パンくずの各要素(その階層の末尾へ移動)
- フォルダ行の上に800ms留まるとそのフォルダを開き、さらに深い場所へドロップできるようにする
- 移動できないドロップ先は薄く表示し、「階層の上限(3段)を超えます」などの理由をツールチップで出す

### 移動先の選択ダイアログ

フォルダだけのツリーを展開/折りたたみで表示し、最上部に「ルート」を置く。移動できないフォルダは理由付きで無効化し、ダイアログ内から新しいフォルダも作れるようにする。取り込みダイアログの「その他の場所…」も同じコンポーネントを使う。

### 元に戻す・ゴミ箱

- 構造を変える操作の直前のVaultを1件だけメモリに保持し、トースト「移動しました \[元に戻す\]」を6秒出す。編集モード中は Cmd/Ctrl+Z も使える。ロック時に破棄
- ゴミ箱は自動では空にしない。シークレットを失うとそのアカウントにログインできなくなるため。完全削除と「ゴミ箱を空にする」にはマスターパスワードの再入力を求める

### 保存処理

変更はすべて `vaultRepo.mutate(op)` を通す。複数ウィンドウのサイドパネルが同時に書かないよう、Web Locks API で排他する。

```ts
async function mutate(op: (v: Vault) => Result<Vault, TreeError>) {
  return navigator.locks.request('totp-tree-vault', async () => {
    const stored = await readVaultBlob();
    if (stored.rev !== local.rev) local = await decryptVault(stored); // 他ウィンドウの変更を取り込む
    const next = op(local.vault);           // 最新状態に対して操作を適用
    if (!next.ok) return next;              // 例: 他ウィンドウで移動先が削除されていた
    await writeVaultBlob(await encryptVault(next.value), stored.rev + 1);
    return next;
  });
}
```

他のサイドパネルは `chrome.storage.onChanged` で `vault` の変更を受け、復号し直して表示を更新する。

## TOTP生成と otpauth URI の仕様

TOTP・Base32・URI解析はUIに依存しない `src/core/` の純粋関数として実装し、RFCのテストベクタをすべて通すことを完了条件にする。

### TOTP(`src/core/totp.ts`)

```ts
export async function totp(p: OtpParams, nowMs: number, keyCache?: KeyCache): Promise<string>
export function counterAt(period: number, nowMs: number): bigint      // floor(nowMs / 1000 / period)
export function secondsRemaining(period: number, nowMs: number): number
```

1. カウンタ T = floor(Unix秒 / period)。T0 = 0
2. 鍵 = Base32デコードしたシークレット。`crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' | 'SHA-256' | 'SHA-512' }, false, ['sign'])`
3. メッセージ = T を8バイトのビッグエンディアンにしたもの(`DataView.setBigUint64`)
4. 動的切り詰め: offset = HMACの最終バイト & 0x0f、bin = (h\[offset\] & 0x7f) << 24 | h\[offset+1\] << 16 | h\[offset+2\] << 8 | h\[offset+3\]
5. コード = bin mod 10^digits を先頭ゼロ埋め

### Base32(`src/core/base32.ts`)

- RFC 4648 のアルファベット(A〜Z、2〜7)。小文字、空白、ハイフン、末尾の `=` を許容して正規化する
- それ以外の文字、または端数ビットが0でない入力はエラー
- エンコードはテストとQRエクスポート用(パディングなしで出力)

### otpauth URI(`src/core/otpauth.ts`)

```ts
export function parseOtpauth(uri: string): Result<ParsedOtp, ParseError>
export function buildOtpauth(p: OtpParams, label: { issuer?: string; account?: string }): string
```

- `new URL()` は使わない(非特別スキームの解釈がブラウザバージョンで変わりうるため)。`/^otpauth:\/\/(totp|hotp)\/([^?]*)(?:\?(.*))?$/i` で分解し、クエリは `URLSearchParams` で読む
- ラベルはデコード前の最初の `:` で issuer と account に分け、それぞれを `decodeURIComponent` して前後の空白を除く
- 生の `:` がない場合は、デコードして前後の空白を除いたラベル全体を account とする。ただし、空でないクエリの issuer に `:` を続けた文字列で始まる場合は、その接頭辞と残りの前後の空白を除く。これにより issuer のない `user%3Aadmin` は `user:admin` として往復できる
- `issuer` パラメータがあれば、ラベル側の issuer より優先する
- `secret` は必須。`algorithm`(SHA1/SHA256/SHA512、大文字小文字を問わない)、`digits`(6/7/8)、`period`(1以上の整数)は省略時に既定値。範囲外はエラー
- 未知のパラメータ(`image` など)は無視する
- `hotp` は `UNSUPPORTED_TYPE` エラー

### テストベクタ

TOTPは [RFC 6238 Appendix B](https://www.rfc-editor.org/rfc/inline-errata/rfc6238.html) の表をそのまま使う(8桁、30秒)。鍵はアルゴリズムごとに異なり、SHA1 は ASCII `12345678901234567890`(20バイト)、SHA256 はそれを繰り返した32バイト、SHA512 は64バイトを使う([正誤表 EID 2866](https://rfc-editor.org/errata/eid2866))。

| Unix秒 | SHA1 | SHA256 | SHA512 |
| --- | --- | --- | --- |
| 59 | 94287082 | 46119246 | 90693936 |
| 1111111109 | 07081804 | 68084774 | 25091201 |
| 1111111111 | 14050471 | 67062674 | 99943326 |
| 1234567890 | 89005924 | 91819424 | 93441116 |
| 2000000000 | 69279037 | 90698825 | 38618901 |
| 20000000000 | 65353130 | 77737706 | 47863826 |

Base32 は RFC 4648 第10節のベクタ(`f` → `MY`、`fo` → `MZXQ`、`foobar` → `MZXW6YTBOI` など)を、パディングあり・なしの両方で確かめる。

otpauth 解析は次のケースを必ず含める。

| 入力 | 期待結果 |
| --- | --- |
| `otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co` | issuer `ACME Co`、account `john@example.com`、SHA1 / 6 / 30 |
| `otpauth://totp/john?secret=jbswy3dpehpk3pxp` | issuer なし、account `john`、シークレットは大文字に正規化 |
| `otpauth://totp/Old:john?secret=JBSWY3DPEHPK3PXP&issuer=New` | issuer `New`(パラメータ優先) |
| `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=sha256&digits=8&period=60` | SHA256 / 8 / 60 |
| `otpauth://totp/x?issuer=A` | `MISSING_SECRET` |
| `otpauth://totp/x?secret=JBSW1!` | `INVALID_SECRET` |
| `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10` | `INVALID_DIGITS` |
| `otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0` | `UNSUPPORTED_TYPE` |
| `https://example.com` | `NOT_OTPAUTH` |

`buildOtpauth` で生成したURIを `parseOtpauth` に通すと元の値に戻ること(往復一致)も fast-check で検証する。

## ディレクトリ構成と manifest

`src/core/` は chrome API も React も import しない純粋ロジックの層とし、ESLint の `no-restricted-imports` で強制する。単体テストはこの層に集中させる。拡張名は仮に「TOTP Tree」とする。

```text
totp-tree/
├── wxt.config.ts               # manifest、権限、CSP(本番のみ)
├── entrypoints/
│   ├── background.ts           # SW: コマンド、右クリックメニュー、キャプチャ中継、自動ロック
│   ├── qr-overlay.content.ts   # registration: 'runtime'(executeScript でのみ注入)
│   ├── sidepanel/              # メインUI
│   │   ├── index.html
│   │   └── main.tsx
│   ├── print/                  # QR印刷用シート(unlisted page)
│   └── offscreen/              # クリップボード消去(任意機能)
├── src/
│   ├── core/                   # 純粋ロジック
│   │   ├── types.ts
│   │   ├── base32.ts
│   │   ├── totp.ts
│   │   ├── otpauth.ts
│   │   ├── tree.ts
│   │   ├── search.ts
│   │   └── envTag.ts
│   ├── crypto/
│   │   ├── kdf.ts              # PBKDF2 → KEK
│   │   └── vaultCrypto.ts      # DEKの包み/展開、Vaultの暗号化/復号
│   ├── storage/
│   │   ├── vaultRepo.ts        # 読み書き、mutate、onChanged
│   │   ├── session.ts          # storage.session のDEK
│   │   └── settings.ts
│   ├── qr/
│   │   ├── crop.ts             # dataURL → 切り抜き ImageData
│   │   ├── decode.ts           # BarcodeDetector → jsQR
│   │   └── render.ts           # qrcode-generator で SVG 生成
│   ├── messaging/types.ts
│   └── ui/
│       ├── store.ts            # Zustand + useSyncExternalStore のストア
│       ├── screens/            # Setup, Unlock, Browse, Search, Trash, Settings, Backup
│       ├── dialogs/            # Import, BulkImport, Move, QrExport, EntryEdit
│       └── components/         # FolderRow, EntryRow, CodeDisplay, CountdownRing, Breadcrumb, Toast
└── tests/
    ├── unit/                   # Vitest
    ├── e2e/                    # Playwright
    └── fixtures/               # テスト用QRページ、otpauth一覧
```

### wxt.config.ts

```ts
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ command }) => ({
    name: 'TOTP Tree',
    minimum_chrome_version: '116',
    permissions: [
      'sidePanel', 'storage', 'activeTab', 'scripting', 'contextMenus',
      'alarms', 'idle', 'clipboardWrite', 'offscreen',
    ],
    optional_host_permissions: ['<all_urls>'],
    action: { default_title: 'TOTP Tree' },
    commands: {
      'start-qr-capture': {
        suggested_key: { default: 'Alt+Shift+Q' },
        description: '画面のQRコードを範囲選択で読み取る',
      },
      'open-panel': {
        suggested_key: { default: 'Alt+Shift+O' },
        description: 'TOTP Tree を開く',
      },
    },
    ...(command === 'build' && {
      content_security_policy: {
        extension_pages:
          "default-src 'self'; script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'",
      },
    }),
  }),
});
```

`side_panel.default_path` は WXT が `entrypoints/sidepanel/` から生成するので、手で書かない。

### background.ts の骨格

```ts
export default defineBackground(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'qr-capture',
        title: 'この画面のQRコードを読み取る',
        contexts: ['all'],
      });
    });
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (tab?.windowId === undefined) return;
    chrome.sidePanel.open({ windowId: tab.windowId }); // この行より前に await を置かない
    if (command === 'start-qr-capture' && tab.id !== undefined) void startCapture(tab.id);
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== 'qr-capture' || tab?.windowId === undefined) return;
    chrome.sidePanel.open({ windowId: tab.windowId });
    if (tab.id !== undefined) void startCapture(tab.id);
  });

  chrome.runtime.onMessage.addListener(handleMessage); // QR_REGION_SELECTED など
  chrome.alarms.create('autolock', { periodInMinutes: 1 });
  chrome.alarms.onAlarm.addListener(checkAutoLock);
  chrome.idle.onStateChanged.addListener((s) => { if (s === 'locked') void lockIfConfigured(); });
});
```

サービスワーカーはいつでも停止しうるので、状態(最終操作時刻、キャプチャ中のタブIDなど)はグローバル変数ではなく `chrome.storage.session` に置く。リスナーはすべてトップレベルで同期的に登録する。

## 実装フェーズと受け入れ基準

実装は次の9フェーズを順に進める。各フェーズの終わりに `pnpm typecheck`、`pnpm test`、`pnpm build` を通し、フェーズ単位でコミットする。仕様に曖昧な点があれば、実装前に本書の該当節へ決定内容を追記する。

### Phase 0: 雛形

- [ ] WXT の React テンプレートで初期化し、pnpm、TypeScript strict、ESLint、Prettier、Vitest を入れる
- [ ] `wxt.config.ts` を「ディレクトリ構成と manifest」のとおりにする。`src/core/` の import 制限を ESLint に設定
- [ ] 空のサイドパネルと、`setPanelBehavior` だけの background

受け入れ基準: `pnpm dev` で拡張が読み込まれ、ツールバーのアイコンでサイドパネルが開く。`pnpm build` の manifest にCSPが入っている。

### Phase 1: コアロジック

- [ ] `base32.ts` `totp.ts` `otpauth.ts`
- [ ] `tree.ts`(編集操作の全関数と不変条件チェッカ `assertInvariants`)
- [ ] `search.ts` `envTag.ts`

受け入れ基準: 「TOTP生成と otpauth URI の仕様」のテストベクタが全件通る。ランダムな編集操作列を適用しても不変条件が崩れないことを fast-check で確認する。`src/core/` の行カバレッジ90%以上。

### Phase 2: 暗号化ボールト

- [ ] `kdf.ts` `vaultCrypto.ts` `session.ts` `settings.ts`
- [ ] `vaultRepo.ts`(Web Locks による `mutate`、`rev` の競合検知、`onChanged` での再読み込み)
- [ ] セットアップ画面、ロック画面、パスワード変更
- [ ] 自動ロック(alarms、idle、手動)と `VAULT_LOCKED` のブロードキャスト

受け入れ基準: 誤ったパスワードでは復号できない。ブラウザ再起動後はロック画面から始まる。`chrome.storage.local` をダンプしてもシークレットもフォルダ名も平文で現れない。パスワード変更後は旧パスワードで開けない。

### Phase 3: 閲覧UI

- [ ] ブラウズ画面(ドリルダウン、パンくず、最近使った)
- [ ] エントリ行(コード、リング、次のコード、prod の赤線)とコピー + トースト
- [ ] 検索とキーボード操作

受け入れ基準: 5サービス × 5環境 × 5ロール(125件)のデータで、検索の入力から表示まし50ms以内。同じシークレットを登録した既存の認証アプリとコードが一致する。マウスを使わずに検索からコピーまでできる。

### Phase 4: 手動取り込み

- [ ] 手動入力(URI / シークレットの自動判別)
- [ ] 画像の貼り付け・ドロップ(`src/qr/decode.ts` をここで実装)
- [ ] 取り込みダイアログ(初期値の推定、重複チェック)と移動先の選択ダイアログ
- [ ] 一括取り込み

受け入れ基準: 今使っている Authenticator 拡張のテキストバックアップを全件取り込める。同じシークレットを再度取り込むと重複警告が出る。

### Phase 5: QR範囲選択

- [ ] オーバーレイのコンテンツスクリプト
- [ ] ショートカット、右クリックメニュー、サイドパネルのボタン(任意権限の要求を含む)
- [ ] `crop.ts` と切り抜き→デコード→取り込みダイアログの接続、ロック中の保留
- [ ] 注入できないページでの案内

受け入れ基準: テスト計画のQRフィクスチャ6種すべてで読み取れる。`chrome://` ページでは案内が出る。Escでオーバーレイが消える。キャプチャ画像にオーバーレイが写り込まない。

### Phase 6: 階層編集

- [ ] 編集モード、名前変更、環境タグ、エントリ詳細の編集
- [ ] 並べ替えと移動のDnD(フォルダ行、パンくず、800msでの自動展開)
- [ ] 複数選択、フォルダ化、フォルダ解除
- [ ] ゴミ箱画面、元に戻す

受け入れ基準: 「階層構造の編集操作」の操作一覧がすべてUIから実行できる。不正な移動先は理由付きで無効になる。元に戻すで直前の状態に戻る。2つのウィンドウで交互に編集しても変更が失われない。

### Phase 7: QRエクスポートとバックアップ

- [ ] `render.ts`、1件表示ダイアログ(PNG保存を含む)、連続表示、印刷用シート
- [ ] 暗号化バックアップ: `totp-tree-backup-YYYYMMDD.json` に、書き出し時に入力するパスワードから導出した鍵と `additionalData: "totp-tree:v1:backup"` でVaultを暗号化して保存(JSON形式: `format: "totp-tree-backup"`, `version: 1`, `exportedAt`, `kdf`, `data` — `wrappedKey`/`rev`/`updatedAt` なし)
- [ ] 復元: 「置き換え」(確認あり)か「追加」(ルートに「復元 YYYY-MM-DD」フォルダを作り配下に入れる)。追加対象に3段目のフォルダがある場合は、確認後に復元フォルダを作らずルート直下の末尾へ追加する。既存の同名項目も上書きしない
- [ ] otpauth URI 一覧テキストの書き出し(平文になる旨の警告とパスワード再入力あり)

受け入れ基準: 書き出したQRをスマホの認証アプリで読み取ると同じコードが出る。印刷プレビューでA4 1枚に12件並ぶ。ロックすると表示中のQRが消える。バックアップを別のChromeプロファイルで復元できる。

### Phase 8: 仕上げ

- [ ] クリップボード自動消去(オフスクリーン文書)、設定画面
- [ ] アクセシビリティ(フォーカス表示、`aria-label`、コントラスト)、アイコン
- [ ] README(インストール、ショートカット、バックアップの注意)と `wxt zip`

受け入れ基準: キーボードだけで主要操作が完結する。配布用zipを「パッケージ化されていない拡張機能を読み込む」で展開しても動く。

## テスト計画

正しさの中心は `src/core/` と暗号化層の単体テストで担保し、E2Eは「QRを囲んで登録し、コピーできる」の通しと、平文が漏れていないことの確認に絞る。

### 単体テスト(Vitest)

| 対象 | 内容 |
| --- | --- |
| `base32` | RFC 4648 のベクタ、不正文字、空白・小文字・パディングの正規化 |
| `totp` | RFC 6238 の表、カウンタの境界(29秒と30秒)、6/7/8桁 |
| `otpauth` | 解析ケースの表、`buildOtpauth` ↔ `parseOtpauth` の往復(fast-check) |
| `tree` | 全操作の正常系と各エラー、ランダム操作列での不変条件(fast-check) |
| `search` | AND検索、並び順 |
| `envTag` | フォルダ名からの推定 |
| `vaultCrypto` | 暗号化→復号の往復、誤パスワードでエラー、暗号文改ざんでエラー、暗号化ごとにIVが異なること |
| `crop` | 倍率計算(DPR 1/2、ズーム150%)、画像端でのクリップ |

Node 20 以降は `globalThis.crypto.subtle` が使えるので、暗号とTOTPのテストはモックしない。PBKDF2の反復回数だけテスト時は1,000回に下げる(引数で渡せるようにしておく)。

### E2E(Playwright)

- `chromium.launchPersistentContext` に `--disable-extensions-except` と `--load-extension` を渡して本番ビルドを読み込む。拡張IDはサービスワーカーのURLから取る
- サイドパネルは Playwright から直接操作できないため、`chrome-extension://<id>/sidepanel.html` を通常のタブで開いて操作する
- テストでは `activeTab` を付与できないので、E2E用ビルド(WXT の mode `e2e`)では `host_permissions: ["http://localhost/*", "<all_urls>"]` を足す。キャプチャは `START_QR_CAPTURE` を送って始め、`page.mouse` でドラッグする
- 平文漏えの確認: 既知のシークレットとフォルダ名で登録した後、サービスワーカーから `chrome.storage.local.get(null)` を取り出して文字列検索し、見つからないことを確認する

### QRフィクスチャ

`tests/fixtures/qr-pages/` に、既知の otpauth URI を `qrcode`(devDependency)で描いたページを用意し、すべて deviceScaleFactor 1 と 2 の両方で走らせる。

1. 白背景の200pxのQR
2. 120pxの小さいQR(2倍拡大での再試行が効くこと)
3. 暗い背景に白黒反転したQR
4. ページズーム150%でスクロールした位置にあるQR
5. クロスオリジン iframe 内のQR
6. canvas に描画したQR

### 手動確認リスト

- [ ] Retinaディスプレイと外部モニタ(DPR 1)の両方で範囲選択ができる
- [ ] テスト用アカウントで、AWSの仮想MFAデバイス登録画面と GitHub の2FA設定画面のQRを読み取り、そのまま登録を完了できる
- [ ] 2つのウィンドウでサイドパネルを開き、片方の編集がもう片方に反映される
- [ ] Macの画面ロックで即座にロックされる
- [ ] QRエクスポートをスマホの認証アプリで読み取り、コードが一致する
- [ ] 印刷用シートをPDFに保存し、レイアウトが崩れていない

## 要検証事項と将来拡張

次の点はドキュメントや公開情報だけでは確定できないため、該当フェーズの最初に小さく試してから本実装に入る。

| 項目 | 確認するフェーズ | 想定と違った場合 |
| --- | --- | --- |
| ショートカット由来の `activeTab` で、数秒後(ドラッグ完了後)の `captureVisibleTab` が通るか | Phase 5 | 通らなければ `<all_urls>` を必須権限に切り替える |
| ツールバーアイコンでサイドパネルを開いた直後は `activeTab` が付いているか | Phase 5 | 付いていれば、ボタン経由でもそのタブに限り任意権限なしで読み取れる |
| CSP `connect-src 'none'` が WXT の本番ビルドとサービスワーカーで問題なく動くか | Phase 0 | 動かない箇所だけ `'self'` を許可する |
| `navigator.locks` が複数ウィンドウのサイドパネル間で共有されるか | Phase 2 | `rev` による楽観的排他(不一致なら再読み込みして再適用)だけにする |
| macOSのサイドパネルで `BarcodeDetector` が `qr_code` を返すか | Phase 4 | jsQRだけで運用する |
| Authenticator 拡張のバックアップに Steam/Blizzard のアカウントがある場合の形式 | Phase 4 | [その場合は標準形式にならない](https://authenticator.cc/docs/en/export-and-import)ため、JSON形式の読み込みを追加するか、該当アカウントを除いて書き出す |

### 将来拡張(v1.1以降)

- Google Authenticator の移行形式(`otpauth-migration://`)の取り込みと、複数件を1つのQRにまとめる書き出し
- 今開いているタブのドメインに一致するエントリを一覧の先頭に出す(`sourceOrigin` を使う。`tabs` 権限か任意のホスト権限が必要)
- Touch ID などによるロック解除(WebAuthn の PRF 拡張。拡張ページで使えるかは要調査)
- ツリー全体を見渡して編集できる整理ビュー
- 暗号化したままのクラウド同期、チーム共有
- 時刻のずれを秒単位で補正する設定

## 参考資料

- [chrome.sidePanel API リファレンス](https://developer.chrome.com/docs/extensions/reference/api/sidePanel.md.txt)
- [activeTab とサイドパネルに関する Chromium Extensions の議論](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/DET2SXCFnDg)
- [ショートカットから sidePanel.open を呼ぶ際の注意(Chromium Extensions)](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/rhReJ0n9qkQ)
- [WXT: Side Panel エントリポイント](https://wxt.dev/entrypoints/sidepanel)
- [BarcodeDetector の対応状況(MDN browser-compat-data)](https://chromium.googlesource.com/external/github.com/mdn/browser-compat-data/+/HEAD/api/BarcodeDetector.json)
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [RFC 6238(正誤表反映版)](https://www.rfc-editor.org/rfc/inline-errata/rfc6238.html)、[正誤表 EID 2866](https://rfc-editor.org/errata/eid2866)
- [Authenticator 拡張: Standard Backup Format](https://authenticator.cc/docs/en/otp-backup-developer)、[Export and Import Backups](https://authenticator.cc/docs/en/export-and-import)
