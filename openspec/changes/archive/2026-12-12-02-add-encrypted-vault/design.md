# Design

## Context

動機は proposal.md の Why を参照。要件は specs/ 配下の5つの capability（vault-encryption / vault-lock / vault-storage / extension-settings / extension-messaging）を参照。

前提と制約:

- 00-scaffold-extension で WXT + React + TypeScript strict の雛形、サイドパネルとサービスワーカーのエントリポイント、manifest の権限（`storage` / `alarms` / `idle`）と本番 CSP（`connect-src 'none'`）が用意されている
- 01-add-otp-core でボールトの型（`Vault` / `TreeNode`）、ツリー操作（`Result<Vault, TreeError>` を返す純粋関数）、空のボールトの生成が `src/core/` に用意されている
- 復号済みデータを扱うのはサイドパネルだけ。サービスワーカーとコンテンツスクリプトはシークレットに触れない（SPEC.md『全体アーキテクチャと技術スタック > 実行コンテキストの責務』）
- サービスワーカーはいつでも停止しうる。状態は `chrome.storage.session` に置き、リスナーはトップレベルで同期的に登録する（SPEC.md『ディレクトリ構成と manifest > background.ts の骨格』）
- 実行時依存を増やさない。暗号は Web Crypto API だけで実装する（SPEC.md『全体アーキテクチャと技術スタック > 技術スタック』）
- `minimum_chrome_version` は 116

## Goals / Non-Goals

**Goals:**

- 暗号層（鍵導出、DEK の包み/展開、ボールトの暗号化/復号）を `chrome.*` に依存しない純粋な非同期関数にし、Node 上の実物の Web Crypto で単体テストできるようにする
- ボールトの書き込みを1つの関数に集約し、パスワード変更や反復回数の引き上げも同じ排他と rev の規則に従わせる
- ロック処理を1つの関数に集約し、サービスワーカー（自動ロック・画面ロック）とサイドパネル（手動ロック）のどちらから呼んでも同じ順序で動くようにする
- 後続 change（03 / 05 / 06 / 07）がロック時の破棄処理を追加できる差し込み口を用意する

**Non-Goals:**

- ブラウズ画面とヘッダー（ロックボタンのヘッダー上の配置と、手動ロック前の最終使用時刻の保存を含む）（03）、設定を編集する画面（08）
- 秘密情報をログとエラーメッセージに出さない規則（00 の extension-shell が持つ。本 change の暗号層・保存経路・画面もこれに従う）
- ロック中に読み取った QR の保留と、ロック画面のその案内文（05）
- 元に戻す用スナップショットの破棄（06）、表示中の QR の破棄と暗号化バックアップ（07）
- Playwright による E2E 基盤（05）。本 change の受け入れ確認は単体テストと手動確認で行う
- Argon2 などへの KDF の変更、生体認証によるロック解除（SPEC.md『要検証事項と将来拡張 > 将来拡張』）

## Decisions

### D1. 鍵の階層と暗号の使い方

出典: SPEC.md『セキュリティ設計 > 鍵の構成と処理手順』『データモデル > 永続化形式』

- KEK は `crypto.subtle.deriveKey`（PBKDF2 / SHA-256 / 16バイトのソルト / 既定600,000回）で AES-GCM 256bit・`extractable: false`・用途 `encrypt` `decrypt` として導出する。パスワードは NFC 正規化してから UTF-8 にする
- DEK は `crypto.getRandomValues` で32バイトを生成する。包むときは DEK の生バイトを KEK で AES-GCM 暗号化（追加認証データ `totp-tree:v1:key`）、ボールトは `JSON.stringify` → UTF-8 を DEK で AES-GCM 暗号化（追加認証データ `totp-tree:v1:data`）する。IV は毎回 `crypto.getRandomValues` で12バイト
- 既定の反復回数は定数 `DEFAULT_KDF_ITERATIONS = 600_000` とし、暗号層の関数は反復回数を引数で受け取れるようにする（テストでは1,000回）

採用理由: DEK の生バイトは `chrome.storage.session` に置くので、どのみち生バイトで扱う。`encrypt` / `decrypt` で包めば DEK を `extractable` な `CryptoKey` として持ち回る必要がなく、包む処理とボールトの暗号化が同じ形（IV + 暗号文 + 追加認証データ）にそろう。2段構成にすることでパスワード変更が wrappedKey の置き換えだけで済み、07 のバックアップ形式（`wrappedKey` なしの同じ構造）とも整合する。

代替案:
- `wrapKey` / `unwrapKey` を使う: 出力は同等だが、展開後に生バイトを session へ置くため `extractable: true` が必要になり利点がない
- パスワード由来の鍵でボールトを直接暗号化する: パスワード変更のたびにボールト全体を再暗号化することになり、反復回数の引き上げも重くなる
- Argon2id / scrypt: Web Crypto に無く、WASM などの実行時依存が増える。SPEC.md の依存最小の方針に反する

### D2. モジュール構成

出典: SPEC.md『ディレクトリ構成と manifest』

| モジュール | 責務 |
| --- | --- |
| `src/crypto/kdf.ts` | `deriveKek(password, salt, iterations)`、`DEFAULT_KDF_ITERATIONS` |
| `src/crypto/vaultCrypto.ts` | `createVaultBlob` / `unlockVaultBlob` / `encryptVaultData` / `decryptVaultData` / `rewrapDek`、エラー型（`WrongPasswordError` / `CorruptedVaultError` / `UnsupportedFormatError`）、`VaultBlob` 型 |
| `src/crypto/base64.ts` | `Uint8Array` ↔ Base64（`btoa` / `atob` をチャンク単位で使う自前実装） |
| `src/storage/session.ts` | DEK と最終操作時刻の読み書き、`lockVault()` |
| `src/storage/settings.ts` | `DEFAULT_SETTINGS`、`sanitizeSettings(unknown)`、`getSettings()`、`updateSettings(partial)` |
| `src/storage/vaultRepo.ts` | `readBlob` / `createInitial` / `mutate` / `replaceEnvelope` / `subscribe` |
| `src/messaging/types.ts` | `Msg` 型（SPEC.md のメッセージ定義そのまま）、`isMsg`、`isOwnSender`、`isFromSidePanel`、`broadcast` |
| `src/ui/store.ts` | React の `useSyncExternalStore` で購読するストア（ロック状態、復号済みボールト、rev、DEK の `CryptoKey`）、`onLock` の登録口 |
| `src/ui/screens/` | `Setup` / `Unlock` / `ChangePassword` と仮のメイン画面 |

React 外のイベントからもストアを更新できるよう、変更時だけ新しいスナップショットを作り、購読者に通知する。Phase 2 では状態管理用の依存を追加しない。

`src/crypto/` は `chrome.*` を使わない。`src/storage/` は `chrome.storage` を直接呼ばず、get / set / remove / onChanged だけを持つ薄いアダプタを引数で受け取り（既定は `chrome.storage.local` / `chrome.storage.session`）、排他も `withLock(name, fn)` として受け取る（既定は `navigator.locks.request`）。

採用理由: 暗号層をモックなしでテストでき、保存経路の競合をテストで決定的に再現できる。

代替案: WXT の `fakeBrowser` でテストする。コードが `chrome.*` を直接呼ぶ前提だと対象外になり得るうえ、00 の Vitest 設定に依存するので採らない。

### D3. ロック解除の手順と DEK の置き方

出典: SPEC.md『セキュリティ設計 > 鍵の構成と処理手順』、『全体アーキテクチャと技術スタック > ストレージ』

1. `vault` を読み、`format` / `version` を確認する（対応外なら `UnsupportedFormatError`）
2. 保存された kdf で KEK を導出し、wrappedKey を復号する。GCM の認証失敗は `WrongPasswordError`
3. DEK で data を復号する。失敗は `CorruptedVaultError`
4. `chrome.storage.session.set({ dek: <Base64>, lastActivityAt: Date.now() })` を1回の呼び出しで行う
5. DEK を `extractable: false` の `CryptoKey` として読み込み、ストアに復号済みボールトと rev を入れる。生バイトの配列はゼロで上書きして手放す（ベストエフォート）
6. 反復回数が `DEFAULT_KDF_ITERATIONS` より低ければ、メイン画面を出した後にバックグラウンドで D6 の `replaceEnvelope` により包み直す

SPEC.md は「DEK を session に保存 → Vault を復号」の順だが、data の復号に成功してから DEK を置く。破損したボールトで DEK だけが session に残り、他のサイドパネルが中途半端にロック解除状態になるのを防ぐため。

`chrome.storage.session` の `setAccessLevel` は呼ばない（既定の `TRUSTED_CONTEXTS` のまま）。サイドパネルは起動時に `dek` があれば、パスワードを求めずに同じ手順の 3〜5 を行う。ロック画面を表示中のサイドパネルは `chrome.storage.session.onChanged` で `dek` が置かれたことを検知したら、同様にロック解除状態へ移る。

代替案: DEK をサービスワーカーのメモリに置き、メッセージで配る。サービスワーカーが停止すると消え、シークレットに触れないという責務分担にも反する。

### D4. ロック処理を `lockVault()` に集約する

出典: SPEC.md『セキュリティ設計 > ロック条件』

`lockVault()` は `chrome.storage.session.remove(['dek', 'lastActivityAt'])` の完了を待ってから `broadcast({ type: 'VAULT_LOCKED' })` を送る。`broadcast` は `chrome.runtime.sendMessage` の「受信側が無い」エラーを握りつぶす。何度呼んでも結果が同じになるようにする。

- サービスワーカー: 自動ロックと画面ロックで呼ぶ
- サイドパネル: `lockVault()` → 自分自身の `lockLocal()` の順に呼ぶ `lockNow()` をストアから公開し、ロックボタンはこれを呼ぶ（`sendMessage` は送信元のページには届かないため、自分の破棄は直接行う）。03 がヘッダー右端に置くロックボタンは、保存待ちの最終使用時刻を保存してから `lockNow()` を呼ぶ（その保存は 03 の範囲）
- サイドパネルは `VAULT_LOCKED` の受信と、`chrome.storage.session.onChanged` で `dek` が消えたことの検知の両方で `lockLocal()` を呼ぶ。`lockLocal()` はストアのボールト・DEK の `CryptoKey`・rev を捨て、`onLock` に登録された破棄処理をすべて実行してからロック画面へ切り替える。後続 change は HMAC 鍵のキャッシュ（03）、元に戻す用スナップショット（06）、表示中の QR（07）などの破棄をここに登録する

SPEC.md のメッセージ定義では `VAULT_LOCKED` は「SW → 全サイドパネル」だが、手動ロックではサイドパネルが送る。手動ロック用の要求メッセージ（サイドパネル → SW）を増やさずに済み、サービスワーカーが停止していても即座にロックできるため。

代替案: 手動ロックを `LOCK_REQUEST` のようなメッセージでサービスワーカーに依頼する。メッセージの種類が増え、サービスワーカーの起動待ちが入るので採らない。

### D5. 自動ロックの判定（サービスワーカー）

出典: SPEC.md『セキュリティ設計 > ロック条件』『ディレクトリ構成と manifest > background.ts の骨格』

- `chrome.storage.session` の `lastActivityAt` はロック解除中だけ存在し、ロック解除状態の目印を兼ねる。サービスワーカーは `lastActivityAt` だけを読み、`dek` は読まない
- `ACTIVITY` を受けたら、`lastActivityAt` が存在するときだけ `Date.now()` で上書きする
- アラーム `autolock`（1分周期）はトップレベルで「存在しなければ作る」。起動のたびに `create` し直すと周期が先送りされ続けるため
- `onAlarm` では `lastActivityAt` が無ければ何もしない。あれば `getSettings()` を毎回読み直し、`Date.now() - lastActivityAt >= autoLockMinutes * 60_000` なら `lockVault()`
- `idle.onStateChanged` が `locked` で、`getSettings().lockOnScreenLock` が true なら `lockVault()`
- サービスワーカーは `chrome.storage.onChanged`（全領域）と `chrome.storage.session.onChanged` を購読しない。変更イベントの値に DEK が載るため

サイドパネルは `pointerdown` / `keydown` / `wheel` を捕捉し、10秒間隔で先頭と末尾の両方を送る間引きで `ACTIVITY` を送る。末尾でも送ることで、記録される最終操作時刻が実際より前にならない（早すぎるロックが起きない）。

代替案: サイドパネルが `lastActivityAt` を直接 session に書く。サービスワーカーを起こさずに済むが、SPEC.md の `ACTIVITY` 定義から外れ、送信元の検証も効かなくなるので採らない。

### D6. 保存経路 `vaultRepo`

出典: SPEC.md『階層構造の編集操作 > 保存処理』

- `mutate(op)`: SPEC.md の擬似コードどおり `navigator.locks.request('totp-tree-vault', …)` の中で、保存済みの blob を読む → rev が手元と違えば data を復号し直す → `op` を適用 → 失敗ならそのまま返す → 成功なら暗号化して書き込む。書き込むのは読み直した blob の `data` / `rev`（+1）/ `updatedAt` だけで、`kdf` と `wrappedKey` は読み直した値をそのまま使う。他のウィンドウでのパスワード変更を巻き戻さないため
- 手元の状態（ボールトと rev）は書き込みが成功してから更新する。DEK の `CryptoKey` がストアに無い（ロック済み）ときは `LockedError` を返す
- `replaceEnvelope(fn)`: パスワード変更と反復回数の引き上げ用。同じロックの中で blob を読み直し、`kdf` と `wrappedKey` だけを置き換え、rev を +1 する。反復回数の引き上げはロックの中で回数を再確認し、既に既定値以上なら書かない（2つのウィンドウが同時にロック解除した場合の二重書き込み防止）
- `createInitial(password)`: セットアップ用。ロックの中で `vault` キーが無いことを確認してから rev 1 で書き込む。既にあれば `AlreadyExistsError`
- `subscribe()`: `chrome.storage.local.onChanged` で `vault` の変更を受け、`newValue.rev` が手元の rev と同じなら無視（自分の書き込み）、異なればロック解除中に限り data を復号し直してストアを更新する

パスワード変更は、現在のパスワードで KEK を導出して wrappedKey を復号できることを確認し（得られた DEK の生バイトを使う）、新しいソルトと既定の反復回数で新しい KEK を導出して包み直し、`replaceEnvelope` で保存する。

代替案: サービスワーカーに保存を集約する。排他は簡単になるが、暗号化はサイドパネルで行うので、暗号文の受け渡しと応答待ちが増える。`navigator.locks` が使えない場合の代替として Risks に記す。

### D7. 設定

出典: SPEC.md『データモデル > 永続化形式』

`sanitizeSettings(raw: unknown): Settings` は項目ごとに型と範囲（specs/extension-settings を参照）を確かめ、不正な項目だけ既定値に置き換える純粋関数にする。`getSettings()` は呼ばれるたびに `chrome.storage.local` から読んで `sanitizeSettings` を通す（キャッシュしないので変更が次の判定から効く）。`updateSettings(partial)` は読み直した値に部分的にマージして書く（08 の設定画面が使う）。

代替案: 設定をボールトと一緒に暗号化する。ロック中の自動ロック判定で読めなくなるので採らない（SPEC.md の方針どおり）。

### D8. メッセージの受信規則

出典: SPEC.md『QR範囲選択による取り込み > メッセージ定義』

- `Msg` 型は SPEC.md の定義をそのまま `src/messaging/types.ts` に置く。受信側は `isMsg`（`type` が既知の値か）で実行時に確かめ、`switch (msg.type)` の `default` で `never` への代入による網羅チェックを行う
- すべての受信側で `sender.id === chrome.runtime.id` を確かめる。`chrome.runtime.onMessageExternal` は登録せず、manifest に `externally_connectable` を書かない
- 向きの確認: `ACTIVITY` はサイドパネルの URL（`chrome.runtime.getURL('/sidepanel.html')` で始まる `sender.url`）からだけ受け付ける。`VAULT_LOCKED` は拡張のオリジンからのもの（サービスワーカーかサイドパネル）だけ受け付け、コンテンツスクリプト（`sender.tab` があり `sender.url` がウェブページ）からは受け付けない。QR と印刷のメッセージの向きの確認は 05 / 07 が同じ補助関数で行う
- QR 読み取りでサービスワーカーが扱うのはページのキャプチャ画像だけで、QR の解読はサイドパネルで行う（05 の範囲）。サービスワーカーは画像を中継するだけで中身を解釈しない

代替案: `chrome.runtime.connect` の長期接続でロック通知を配る。サイドパネルの開閉ごとに接続管理が要り、サービスワーカーの停止で切れるので採らない。

### D9. サイドパネルの状態と画面

出典: SPEC.md『UI設計(ドリルダウン・検索・コピー) > 画面一覧』『同 > ヘッダー』

ストアの `status` は `loading` → `setup` / `locked` / `unlocked` / `unsupported` の状態機械にする。起動時に `vault` が無ければ `setup`、`dek` が session にあれば D3 の手順で `unlocked`、それ以外は `locked`。セットアップ画面を表示中に他のウィンドウでボールトが作られたら（`vault` の変更を検知）、`locked` か `unlocked` に切り替える。

画面:
- セットアップ: パスワード2回、8文字未満と不一致はボタンを無効にしてエラー文、12文字未満は推奨表示、復旧不可とバックアップ推奨の説明
- ロック: パスワード1欄とロック解除ボタン。導出中はボタンを無効にしてスピナー。誤りは「パスワードが違います」を出して入力欄を空にし、フォーカスを戻す。破損は「ボールトが破損しています。バックアップから復元してください」
- パスワード変更: 現在のパスワード、新しいパスワード2回。完了したら「変更しました」を出して元の画面へ戻る
- 仮のメイン画面: 「ロック解除済み」の表示、ロックボタン（鍵のアイコン、`aria-label="ロック"`、`lockNow()` を呼ぶ）、パスワード変更画面への導線だけを置く。ヘッダーは作らない。03 がブラウズ画面とヘッダーで置き換え、ロックボタンをヘッダー1段目の右端に配置し直す

### D10. テスト方針

出典: SPEC.md『テスト計画 > 単体テスト』

- Vitest を Node 20 以降で動かし、`globalThis.crypto.subtle` を使う。暗号はモックしない。PBKDF2 は引数で1,000回に下げる
- `vaultCrypto`: 暗号化→復号の往復、誤パスワードで `WrongPasswordError`、data 改ざんで `CorruptedVaultError`、wrappedKey 改ざんでエラー、暗号化ごとに IV が異なる、追加認証データの取り違えでエラー、パスワード変更後に旧パスワードで開けない、反復回数の引き上げ、対応外の版
- 平文が現れないこと: 既知のシークレットとフォルダ名を持つボールトを保存し、フェイクストレージの全内容を `JSON.stringify` して検索する
- `vaultRepo`: 共有のフェイクストレージと同一プロセス内の排他で2つのリポジトリを作り、交互・同時の操作列を fast-check で生成して、成功した操作がすべて残ることと rev が成功回数だけ増えることを確かめる。移動先が削除済みのケース、書き込み失敗、パスワード変更と `mutate` の交差
- `settings`: `sanitizeSettings` の表駆動テスト
- サービスワーカーの判定（`checkAutoLock` など）は時刻と設定を引数で受ける純粋関数に分けてテストする
- 実ブラウザでの確認（ブラウザ再起動、画面ロック、2ウィンドウ）は手動。`chrome.storage.local` のダンプによる平文検査の E2E は 05 の Playwright 基盤の上で追加される想定

### 仮定（SPEC.md に記載のない細部）

1. ボールト作成時の rev は 1 とする
2. パスワードの文字数は Unicode のコードポイント数で数える。前後の空白は除去しない。UTF-8 にする前に NFC 正規化する
3. パスワード変更では現在のパスワードの再入力を求める。新しいソルトを生成し、既定の反復回数で導出する。反復回数の引き上げでも新しいソルトを使う
4. 反復回数の引き上げに失敗してもロック解除は成功として扱い、次のロック解除で再試行する
5. `format` / `version` が対応外のボールトは開かず、上書きもしない。セットアップ画面も出さず、対応していない形式である旨を表示する
6. 他のウィンドウでロック解除されたら、ロック画面を表示中のサイドパネルも追従してロック解除状態になる
7. 設定の有効範囲は specs/extension-settings に記した値とする（上限は設けない。選択肢は 08 の設定画面で決める）
8. パスワード変更画面への恒久的な導線は 08 の設定画面に置く想定。それまでは本 change の仮のメイン画面から開き、03 が仮のメイン画面を置き換える際は、ヘッダーのメニュー（03）にも導線を置くことを推奨する
9. `ACTIVITY` の間引きは10秒間隔・先頭と末尾で送信、対象イベントは `pointerdown` / `keydown` / `wheel`

## Risks / Trade-offs

2026-12-12 検証結果（macOS、Chrome for Testing 159.0.8154.6、`pnpm dev`）: `navigator.locks` は **共有される**。別々のウィンドウで開いた2つのサイドパネルのうち、A が `spike` を15秒間保持中、B の `ifAvailable: true` は `null` を返し、B の `query().held` にも `spike`（exclusive）が現れた。D6 の Web Locks と rev の併用を採用する。

- [`navigator.locks` が複数ウィンドウのサイドパネル間で共有されない（SPEC.md『要検証事項』、Phase 2）] → tasks.md の最初の検証スパイクで確かめる。共有されない場合は `withLock` を何もしない実装に差し替え、rev による楽観的排他だけにする（書き込み直前にもう一度 rev を読み、変わっていれば読み直して操作を再適用する。再試行は3回まで）。読む→書くの間に数ミリ秒の競合窓が残るが、人が2つのウィンドウで同時に保存する確率は低いとして受け入れる。厳密にする必要が出たら、暗号文と期待する rev だけをサービスワーカーに送り、サービスワーカーの単一スレッド上で比較と書き込みを行う方式に移す（メッセージ型の追加が必要になる）
- [PBKDF2 600,000回が低速な端末で1秒を超える] → スピナーを出し、二重送信を防ぐ。反復回数は blob に保存しているので、将来の変更は引き上げの仕組みで移行できる
- [マスターパスワードを忘れると復旧できない] → セットアップ画面で説明し、07 の暗号化バックアップと QR エクスポートを案内する
- [`chrome.storage.session` の DEK はサービスワーカーからも読める] → サービスワーカーは `dek` を読まない・ストレージ変更イベントを購読しないことを規則にし、コードレビューと `rg` による確認タスクで担保する
- [ロック後も復号済みの文字列が GC まで JS ヒープに残る] → 参照を確実に切ることで対処し、ゼロ化できない残りは受け入れる（文字列は不変のため）
- [自動ロックの遅れ] → 判定が1分周期のため、最大で autoLockMinutes + 1分程度遅れる。SPEC.md の設計どおりとして受け入れる
- [OS によっては画面ロックが `locked` として通知されない] → 無操作の自動ロックが残る。macOS の画面ロックを手動確認リストで確かめる
- [ボールトの破損で開けなくなる] → 自動で上書き・初期化しない。07 のバックアップから復元してもらう

## Migration Plan

新規の保存形式（`format: "totp-tree-vault"`, `version: 1`）を導入するだけで、移行するデータは無い。ロールバックは拡張の削除で `chrome.storage.local` ごと消える（ボールトも消えるため、v1 以降でのロールバックはバックアップの書き出しを前提とする）。将来 `version` を上げる場合は、対応外の版を開かない規則により古い拡張が新しい形式を壊さない。

## Open Questions

- （解決済み）パスワード変更画面への恒久的な導線は 08-polish-v1-release の settings-screen（「マスターパスワード変更への導線」）が持つ。03 で仮のメイン画面が置き換わってから 08 までの間は、03 のヘッダーメニューから一時的に開けるようにしておくと開発中の確認がしやすい（spec には影響しない）
