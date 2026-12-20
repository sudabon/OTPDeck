# Tasks

## 1. 検証スパイク: `navigator.locks` の共有

- [x] 1.1 `pnpm dev` で拡張を読み込み、2つのウィンドウでサイドパネルを開いて、それぞれの DevTools（サイドパネルを右クリック →「検証」）のコンソールで確かめる。ウィンドウ A で `navigator.locks.request('spike', () => new Promise(r => setTimeout(r, 15000)))` を実行し、15秒以内にウィンドウ B で `await navigator.locks.request('spike', { ifAvailable: true }, l => l)` が `null` を返すこと、`(await navigator.locks.query()).held` に `spike` が見えることを確認する（コードは書かない）
- [x] 1.2 結果を design.md の Risks に「共有される / されない」として追記し、共有されない場合は 6.x の `withLock` を rev による楽観的排他（書き込み直前の rev 再確認と最大3回の再適用）に切り替える方針を確定する。確認: design.md に結果と日付が記録されている

## 2. メッセージ定義と受信規則

- [x] 2.1 `src/messaging/types.ts` に SPEC.md の `Msg` / `Rect` / `Size` 型と、実行時の判定 `isMsg`、網羅チェック用の `assertNever` を置く。確認: 未知の `type`・`type` なし・非オブジェクトで `isMsg` が false になる単体テストが通り、`switch` の分岐を1つ消すと `pnpm typecheck` が失敗する
- [x] 2.2 送信元の判定 `isOwnSender`（`sender.id === chrome.runtime.id`）、`isFromSidePanel`、`isFromExtensionPage` を実装する。確認: 他拡張の ID、コンテンツスクリプト（`sender.tab` あり・ウェブの URL）、サイドパネル、印刷ページの各 `sender` を表にした単体テストが通る
- [x] 2.3 `broadcast(msg)` を実装し、受信側がいないときの `chrome.runtime.sendMessage` のエラーを握りつぶす。確認: 受信側なしを模した単体テストで例外が出ない。`rg "onMessageExternal|externally_connectable" src entrypoints wxt.config.ts` が0件

## 3. 設定

- [x] 3.1 `src/storage/settings.ts` に `DEFAULT_SETTINGS`（autoLockMinutes 15 / lockOnScreenLock true / clipboardClearSeconds 0 / showNextCodeWithinSeconds 5 / levelLabels ["サービス","環境","ロール"]）と純粋関数 `sanitizeSettings(raw: unknown)` を実装する。確認: 値なし・非オブジェクト・項目ごとの型違い／範囲外（autoLockMinutes 0 や 1.5、levelLabels の要素数違いや空文字）・正常値の表駆動テストが通り、不正な項目だけが既定値になる
- [x] 3.2 `getSettings()`（毎回読み直して `sanitizeSettings` を通す）と `updateSettings(partial)`（読み直して部分マージ）を、注入したストレージアダプタ経由で実装する。確認: フェイクストレージで、更新直後の `getSettings()` が新しい値を返し、他の項目が保たれる単体テストが通る

## 4. 鍵導出とボールトの暗号化

- [x] 4.1 `src/crypto/base64.ts` に `Uint8Array` ↔ Base64 を実装する（`fetch` を使わない）。確認: 0バイト・1〜3バイト・64KiB 超のランダム配列の往復が一致する単体テスト（fast-check）が通る
- [x] 4.2 `src/crypto/kdf.ts` に `DEFAULT_KDF_ITERATIONS = 600_000` と `deriveKek(password, salt, iterations)`（NFC 正規化 → UTF-8、PBKDF2-SHA256 → AES-GCM 256bit、`extractable: false`）を実装する。確認: 反復1,000回で同じ入力から同じ鍵（同じ暗号文を復号できる）が得られ、`crypto.subtle.exportKey('raw', kek)` が失敗する単体テストが通る
- [x] 4.3 `src/crypto/vaultCrypto.ts` に `VaultBlob` 型、エラー型（`WrongPasswordError` / `CorruptedVaultError` / `UnsupportedFormatError`）、`createVaultBlob` / `unlockVaultBlob` / `encryptVaultData` / `decryptVaultData` / `rewrapDek` を実装する（追加認証データ `totp-tree:v1:key` / `totp-tree:v1:data`、IV は毎回12バイト新規、反復回数は引数で上書き可能）。確認: 4.4 の単体テストが通る
- [x] 4.4 `tests/unit/vaultCrypto.test.ts` を書く（実物の `globalThis.crypto.subtle`、反復1,000回、モックなし）: 暗号化→復号の往復、誤パスワードで `WrongPasswordError`、data の1バイト改ざんで `CorruptedVaultError`、wrappedKey の改ざんでエラー、同じボールトの2回の暗号化で IV と暗号文が異なる、wrappedKey を data の用途で復号するとエラー、`rewrapDek` 後に旧パスワードで開けず新パスワードで開けて data が不変、保存形式のフィールドと salt 16バイト・IV 12バイト、`version: 2` で `UnsupportedFormatError`。確認: `pnpm test` で全件通る
- [x] 4.5 平文が現れないことの単体テストを書く: 既知の Base32 シークレットを持つエントリと既知の名前のフォルダ（日本語名を含む）を 01 のツリー操作で作って blob にし、`JSON.stringify` した全体にシークレット・フォルダ名・エントリ名・パスワードが含まれないことを確かめる。確認: `pnpm test` で通る

## 5. セッション領域とロック処理

- [x] 5.1 `src/storage/session.ts` に DEK の保存・取得（Base64、`dek` キー）、`lastActivityAt` の読み書き、ロック解除時の一括保存（`dek` と `lastActivityAt` を1回の `set` で）を実装する。`setAccessLevel` は呼ばない。確認: フェイクストレージでの単体テストが通り、`rg "setAccessLevel" src entrypoints` が0件
- [x] 5.2 `lockVault()` を実装する: `remove(['dek','lastActivityAt'])` の完了後に `broadcast({ type: 'VAULT_LOCKED' })`。何度呼んでも安全にする。確認: 呼び出し順（削除が先、通知が後）と2回呼んでも例外が出ないことを確かめる単体テストが通る

## 6. 保存経路 `vaultRepo`

- [x] 6.1 `src/storage/vaultRepo.ts` に `withLock` の注入口（既定は `navigator.locks.request('totp-tree-vault', …)`）とストレージアダプタの注入口、`readBlob` を実装する。確認: `pnpm typecheck` が通る
- [x] 6.2 `createInitial(password)` を実装する: ロック内で `vault` キーの不在を確認し、空のボールト（01）を rev 1 で書き込む。既にあれば `AlreadyExistsError`。確認: 2つのリポジトリから同時に呼ぶと片方だけ成功し、ボールトが上書きされない単体テストが通る
- [x] 6.3 `mutate(op)` を実装する: SPEC.md『保存処理』の擬似コードどおり、rev が違えば復号し直して最新状態に適用、失敗なら書かない、書き込むのは data / rev+1 / updatedAt だけで kdf と wrappedKey は読み直した値を使う、手元の状態は書き込み成功後に更新、DEK が無ければ `LockedError`。確認: 6.6 のテストが通る
- [x] 6.4 `replaceEnvelope(fn)` を実装し、パスワード変更（現在のパスワードの確認 → 新しいソルト・既定の反復回数で包み直し）と反復回数の引き上げ（ロック内で回数を再確認し、既定値以上なら書かない）に使う。確認: 反復回数 1,000 のボールトを既定値 2,000 の設定でロック解除すると kdf.iterations が 2,000 になり data が不変、同時に2回引き上げても rev が1しか増えない単体テストが通る
- [x] 6.5 `subscribe(onUpdate)` を実装する: `chrome.storage.local.onChanged` の `vault` で、rev が手元と同じなら無視、異なればロック解除中に限り復号し直して通知する。確認: フェイクストレージで他リポジトリの書き込みを流すと最新ボールトが通知され、自分の書き込みでは通知されない単体テストが通る
- [x] 6.6 `tests/unit/vaultRepo.test.ts` を書く: 共有のフェイクストレージと同一プロセス内の排他で2つのリポジトリを作り、(a) 同時保存で両方の変更が残り rev が2増える、(b) A がフォルダを削除した後に B がそこへ移動するとエラーで保存されず B が最新状態になる、(c) fast-check で生成した交互の操作列で成功した操作がすべて残り rev が成功回数と一致し不変条件（01 の `assertInvariants`）を満たす、(d) 書き込み失敗で手元の状態が進まない、(e) 他リポジトリのパスワード変更の後に `mutate` しても新しい wrappedKey が保たれる、(f) ロック後の `mutate` が `LockedError`。確認: `pnpm test` で全件通る

## 7. サイドパネルのロック状態

- [x] 7.1 `src/ui/store.ts` に `status`（loading / setup / locked / unlocked / unsupported）、復号済みボールト、rev、DEK の `CryptoKey`（`extractable: false`）と、`onLock(fn)` の登録口、`lockLocal()` を実装する。確認: `lockLocal()` 後にボールト・鍵・rev が null になり、登録した破棄処理がすべて呼ばれる単体テストが通る
- [x] 7.2 起動時の判定とロック解除を実装する: `vault` なし → setup、対応外の版 → unsupported、session に `dek` あり → パスワードなしでロック解除、それ以外 → locked。ロック解除は data の復号に成功してから session に保存し、反復回数の引き上げはメイン画面表示後に行う。確認: 単体テストで各分岐の `status` を確かめ、`pnpm dev` でロック解除後に別ウィンドウのサイドパネルを開くとパスワードを求められない
- [x] 7.3 ロックへの追従を実装する: `VAULT_LOCKED`（`isOwnSender` かつ拡張のページから）の受信と `chrome.storage.session.onChanged` での `dek` の削除の両方で `lockLocal()`、`dek` が置かれたらロック画面からロック解除状態へ移る、`vault` が作られたらセットアップ画面から切り替える、`subscribe` でボールトを更新する。確認: `pnpm dev` で2ウィンドウを開き、片方のロック・ロック解除・フォルダ作成（開発用の操作が無い間は 6.6 のテストで代替）がもう片方に反映される
- [x] 7.4 `ACTIVITY` の送信を実装する: ロック解除中の `pointerdown` / `keydown` / `wheel` を捕捉し、10秒間隔で先頭と末尾の両方を送る。確認: フェイクタイマーの単体テストで、連続操作中の送信回数が間引かれ、最後の操作の後に必ず1回送られる

## 8. 画面

- [x] 8.1 セットアップ画面を実装する: パスワード2回、8文字未満と不一致はエラー文を出して設定不可、12文字未満は推奨表示、「忘れると復旧できない、バックアップを推奨」の説明、`AlreadyExistsError` では既存ボールトがある旨を出して切り替える。確認: 7文字・不一致・10文字・12文字で表示と保存の有無が spec のとおりになることを `pnpm dev` で確かめ、`chrome.storage.local` に `vault` が1つだけ作られる
- [x] 8.2 ロック画面を実装する: パスワード1欄とロック解除ボタンだけ、導出中はスピナーとボタン無効、誤りは「パスワードが違います」を出して入力欄を空にしフォーカスを戻す、破損はバックアップからの復元を促す文言。確認: `pnpm dev` で誤パスワード・正パスワード・DevTools で data を1文字書き換えた状態をそれぞれ試し、表示が spec のとおりになる
- [x] 8.3 パスワード変更画面を実装する: 現在のパスワード、新しいパスワード2回、セットアップと同じ規則、導出中のスピナー、完了表示。確認: `pnpm dev` で変更後にロックし、旧パスワードでは「パスワードが違います」、新パスワードではロック解除できる。もう片方のウィンドウはロックされない
- [x] 8.4 ストアに `lockNow()`（`lockVault()` → `lockLocal()`）を公開し、仮のメイン画面（ロック解除済みの表示、ロックボタン `aria-label="ロック"`、パスワード変更への導線）を置いてロックボタンから `lockNow()` を呼ぶ。ヘッダーは作らない（03 がヘッダー右端に配置し直す）。確認: `pnpm dev` で2ウィンドウを開き、片方のロックボタンで両方がロック画面に戻り、`chrome.storage.session` から `dek` と `lastActivityAt` が消える

## 9. サービスワーカーの自動ロック

- [x] 9.1 判定を純粋関数に分けて実装する: `shouldAutoLock(now, lastActivityAt, settings)` と `shouldLockOnIdle(state, settings)`。確認: 境界（ちょうど autoLockMinutes、1ms 前）、`lastActivityAt` なし、`lockOnScreenLock` false、`idle` 状態（`locked` 以外）の表駆動テストが通る
- [x] 9.2 `entrypoints/background.ts` にトップレベルで同期的にリスナーを登録する: `runtime.onMessage`（`isOwnSender` と `isMsg` を確認し、`ACTIVITY` はサイドパネルからのものだけ、`lastActivityAt` があるときだけ更新）、アラーム `autolock`（存在しなければ1分周期で作成）と `onAlarm` → `getSettings()` → `shouldAutoLock` → `lockVault()`、`idle.onStateChanged` → `shouldLockOnIdle` → `lockVault()`。確認: `pnpm build` が通り、`rg "storage\.onChanged|session\.onChanged|['\"]dek['\"]" entrypoints/background.ts` が0件（サービスワーカーが DEK を読まず、変更イベントも購読しない）
- [x] 9.3 自動ロックを実機で確かめる: `pnpm dev` で autoLockMinutes を 1 にした設定を DevTools から書き込み、操作をやめると1〜2分でロック画面に戻る。サービスワーカーを chrome://serviceworker-internals で停止した後もロックされる。操作を続けている間はロックされない
- [x] 9.4 画面ロックとブラウザ再起動を実機で確かめる: macOS で画面をロックして解除するとロック画面になっている、`lockOnScreenLock` を false にするとロックされない、ロック解除中にブラウザを終了して起動し直すとロック画面から始まる、拡張を再読み込みしてもロック画面から始まる

## 10. 仕上げと受け入れ確認

- [x] 10.1 シークレットの取り扱いを点検する: 00 の extension-shell の規則どおり `console` 出力やエラーメッセージにパスワード・DEK・シークレットが含まれないこと、サービスワーカーとコンテンツスクリプトに渡るメッセージに含まれないことをコードレビューで確かめ、`rg "console\.(log|info|debug)" src/crypto src/storage` の結果に機密値の出力が無い
- [x] 10.2 `pnpm typecheck` / `pnpm test` / `pnpm build` がすべて通る
- [x] 10.3 Phase 2 の受け入れ基準を満たすことを確認する: 誤ったパスワードでは復号できない（4.4 と 8.2）、ブラウザ再起動後はロック画面から始まる（9.4）、`chrome.storage.local` をダンプしてもシークレットもフォルダ名も平文で現れない（4.5 の単体テストと、`pnpm dev` のサービスワーカーの DevTools で `await chrome.storage.local.get(null)` に平文の名前が無いこと）、パスワード変更後は旧パスワードで開けない（4.4 と 8.3）

## 実機確認の記録（2026-12-12）

macOS、Chrome for Testing 159.0.8154.6、一時プロファイルで `pnpm dev` の拡張を確認した。

- 7.2〜8.4: 2ウィンドウでの作成・ロック・解除の反映と、解除後に新しく開いたパネルでの自動復号を確認。7文字と確認不一致は保存不可、10文字は推奨表示付きで保存可、12文字は推奨表示なしで保存可。誤入力時のフォーカス、data 改ざん時の復元案内、変更後の旧パスワード拒否も確認した。
- 9.3: 1分設定で操作を76秒間続けてもロックされなかった。操作を止め、サービスワーカーを停止した後、最後の操作記録から約115秒で両方のパネルがロックされ、セッションの鍵と時刻が消えた。
- 9.4: ブラウザ再起動と拡張の再読み込みは、いずれもロック画面から始まった。初回は Chrome の `locked` を観測できず判定を保留した。再試験では Control + Command + Q で Mac をロックし、オン・オフとも macOS のロック・解除と `chrome.idle.onStateChanged` の `locked` → `active` を確認した。
  - `lockOnScreenLock: true` のときは鍵の削除後にサービスワーカーから `VAULT_LOCKED` が届き、Mac に再ログインするとボールトはロック画面だった。`dek` と `lastActivityAt` は両方とも削除済みだった。
  - `lockOnScreenLock: false` のときは鍵の削除も `VAULT_LOCKED` 通知もなく、Mac に再ログインしてもボールトは解除状態を保った。
- 10.3: パネルでテスト用の日本語フォルダとエントリを追加し、サービスワーカーの DevTools で `chrome.storage.local.get(null)` の結果を検索。フォルダ名、エントリ名、Base32 シークレット、テスト用パスワードの平文はなかった。
