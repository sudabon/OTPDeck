# Proposal

## Why

TOTP Tree（TOTP を階層で管理する Chrome 拡張）の後続8フェーズはすべて、同じ manifest・権限・CSP・ビルド基盤の上に載る。外部通信の遮断、権限の最小化、秘密情報をログに出さないといったセキュリティ上の境界は、機能が増えてから締めると漏れが出やすい。そこで最初の change で拡張の外枠を固定し、以後の実装がその枠の中に収まる状態を作る。

## What Changes

- Manifest V3 の拡張「TOTP Tree」の雛形を新規に作る。最小 Chrome バージョンは 116
- 要求する権限を固定する: `sidePanel` `storage` `activeTab` `scripting` `contextMenus` `alarms` `idle` `clipboardWrite` `offscreen` と、任意ホスト権限 `<all_urls>`。`tabs` 権限は要求しない。同期ストレージは使わず、クラウドへ同期しない
- 本番ビルドにだけ CSP（`script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:`）を入れ、外部への通信を遮断する。開発ビルドには HMR があるため入れない
- ツールバーアイコンのクリックと、ショートカット `open-panel`（既定 Alt+Shift+O）でサイドパネルを開く。この change の時点ではサイドパネルの中身は仮の空画面とする
- シークレット・コード・otpauth URI を伏字にするロガーを最初から用意し、以後のログ出力はすべてこれを通す
- 開発基盤を整える: WXT + React テンプレート、pnpm（ロックファイルで依存を固定）、TypeScript strict、ESLint（`src/core/` から chrome API と React の import を禁止するルールを含む）、Prettier、Vitest
- QR 取り込み用のショートカット `start-qr-capture` は manifest に宣言するだけにとどめる。振る舞いは `05-add-qr-region-capture` で実装する
- 要検証事項「CSP `connect-src 'none'` が WXT の本番ビルドとサービスワーカーで問題なく動くか」を、実装の最初に検証スパイクとして確かめる

## Capabilities

### New Capabilities

- `extension-shell`: 拡張の外枠に関する要件。Manifest V3 と最小 Chrome バージョン、要求する権限の範囲、本番ビルドの CSP と外部通信の禁止、クラウド同期をしないこと、リモートコードの禁止と依存の固定、ツールバーアイコンやショートカットからサイドパネルを開く動作、秘密情報をログとエラーメッセージに出さない規則を扱う

### Modified Capabilities

なし

## Impact

- 先行 change: なし（最初の change）。`01-add-otp-core` から `08-polish-v1-release` までの全 change がこの change を前提にする
- 新しく作るもの: リポジトリ直下の拡張プロジェクト一式（`package.json`、`pnpm-lock.yaml`、`wxt.config.ts`、`tsconfig.json`、ESLint・Prettier・Vitest の設定、`entrypoints/background.ts`、`entrypoints/sidepanel/`、`src/core/`、ロガー、単体テスト）
- 依存: 実行時は React と React DOM だけ。開発時は WXT、`@wxt-dev/module-react`、TypeScript、ESLint、Prettier、Vitest。Zustand・dnd-kit・jsQR・qrcode-generator などは、使い始める change で追加する
- manifest: 権限・CSP・コマンドをこの change で確定する。後続 change で権限を追加する場合は、この capability の変更として扱う
- 開発フロー: 各フェーズの終わりに `pnpm typecheck`・`pnpm test`・`pnpm build` を通すという前提を、この change で使える状態にする
