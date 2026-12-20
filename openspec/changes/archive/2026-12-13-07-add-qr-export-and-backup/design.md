# Design

## Context

動機は proposal.md の Why を参照。振る舞いの契約は `specs/qr-export/spec.md` と `specs/vault-backup/spec.md` にある。ここでは実装方針と、SPEC.md に書かれていない細部の決定（【仮定】と表記）をまとめる。

前提となる現状（00〜06 適用後）:

- 復号済みのボールトを扱えるのはサイドパネルだけで、サービスワーカーとコンテンツスクリプトはシークレットに触れない（SPEC.md『全体アーキテクチャと技術スタック > 実行コンテキストの責務』）。印刷ページ `print.html` は「表示中のみ扱う」4 つ目の文脈として、この change で初めて加わる
- 01 の `src/core/otpauth.ts` に `buildOtpauth` / `parseOtpauth`（往復一致を fast-check で検証済み）、`src/core/tree.ts` に `assertInvariants`、`src/core/base32.ts` にパディングなしのエンコードがある
- 02 の `src/crypto/kdf.ts`（PBKDF2-HMAC-SHA256 → AES-GCM 256bit、反復回数は引数で上書き可）と `vaultCrypto.ts`（AES-GCM と用途別 `additionalData`）、`vaultRepo.mutate`（Web Locks と `rev`）、`VAULT_LOCKED` のブロードキャストと各サイドパネルでの破棄処理、`src/messaging/types.ts` の `Msg` と `sender.id` チェックがある
- 03 のヘッダーのメニュー、パス表示、トースト部品、Esc で閉じる順番を管理するオーバーレイのスタック、06 の行メニューと「元に戻す」用のスナップショット、04 の一括取り込みの行解析（`parseBulkText`）と `src/qr/decode.ts`、05 の Playwright E2E 基盤（`pnpm test:e2e`、E2E 用ビルド、起動ヘルパー）がある
- CSP は `connect-src 'none'; img-src 'self' data: blob:`。`downloads` と `tabs` 権限は持たない（SPEC.md『セキュリティ設計 > 権限』『CSP』）

## Goals / Non-Goals

**Goals:**

- 平文のシークレットが拡張の外へ出る 4 経路（QR 表示、PNG、印刷、URI 一覧テキスト）を、マスターパスワードの再入力・明示的な確認・時間とロックによる破棄の 3 つで一様に守る
- ラベル決定・書き出し対象の列挙・URI 一覧の生成・復元時の合成を `src/core/` の純粋関数にし、単体テストと fast-check で正しさを担保する
- 権限・CSP を一切広げずに、ファイル保存と印刷を実現する

**Non-Goals:**

- 複数件を 1 つの QR にまとめる書き出し（`otpauth-migration://`）。SPEC.md『概要とスコープ > v1でやらないこと』で v1.1 候補
- バックアップの自動作成・定期リマインド、クラウドへの保存
- 復元時の重複シークレットの検出と統合（【仮定】後述 D9）
- 他アプリの独自形式（Authenticator 拡張の JSON 形式など）の書き出し

## Decisions

### D1. QR の描画は qrcode-generator でモジュール行列だけを得て、SVG と PNG を自前で組み立てる

出典: SPEC.md『全体アーキテクチャと技術スタック > 技術スタック』（QR生成 = qrcode-generator）、『手動入力・一括取り込み・QRエクスポート > QRエクスポート』（誤り訂正 M、余白 4 モジュール）

- `src/qr/render.ts` に `qrMatrix(text)`（`qrcode(0, 'M')` で型番号を自動選択し、`isDark` から `boolean[][]` を作る）、`renderQrSvg(text)`（`createElementNS` で `<svg>` と 1 本の `<path>` を組み、`viewBox` は「モジュール数 + 8」、`shape-rendering="crispEdges"`）、`renderQrPng(text, scale = 8)`（同じ行列を canvas に塗って `toBlob('image/png')`）を置く
- 理由: 余白をモジュール単位で厳密に制御でき、SVG 文字列を `innerHTML` に流し込まずに済む。画面・PNG・印刷が同じ行列から作られるので内容が必ず一致する。URI は issuer / account をパーセントエンコードするため ASCII だけになり、バイトモードで文字コードの問題が起きない
- 代替案: ライブラリの `createSvgTag()` を `innerHTML` で使う（余白の単位が px で、HTML 文字列の挿入経路が増えるため不採用）。`qrcode` パッケージを実行時依存にする（05 で devDependency としてフィクスチャ生成に使うが、SPEC が実行時依存として選んだのは依存ゼロの qrcode-generator のため不採用）。canvas だけで描く（印刷時の拡大でぼけるため不採用）

### D2. ラベル決定と書き出し対象の列挙は `src/core/exportLabel.ts` の純粋関数にする

出典: SPEC.md『QRエクスポート』のラベル初期値の箇条、『TOTP生成と otpauth URI の仕様 > otpauth URI』

- `defaultLabel(vault, entryId)`、`envNameFor(vault, entryId)`、`applyEnvPrefix(account, envName)`、`isNonStandard(otp)`、`collectExportTargets(vault, folderId)`（ゴミ箱を除き、`children` の順に深さ優先の前順でたどる）を置く。URI は 01 の `buildOtpauth(entry.otp, label)` で作る
- この change のテストで、`buildOtpauth` の出力が spec の形式（5 パラメータを常に含み、空白は `%20`）に一致することを確かめる。既定値のパラメータを省く実装だった場合は、常に出すように直し、01 の往復一致テストが引き続き通ることを確認する
- 理由: 1件表示・連続表示・印刷用シート・URI 一覧の 4 か所で同じ規則を使うため、UI から切り離してテストできる場所に置く
- 代替案: 各コンポーネントで計算する（重複し、規則がずれる危険があるため不採用）
- 【仮定】issuer の値が空なら、ラベルを account だけにして `issuer` パラメータを省く（SPEC の形式は issuer がある前提で書かれているため）
- 【仮定】account が空なら書き出さない（認証アプリ側で無名の項目ができるのを防ぐ）
- 【仮定】「環境名」は、最も近い環境タグ付きの祖先フォルダの名前とする。タグの値（`prod`）ではなくユーザーが付けた名前（例: 「本番」）の方がスマホで見て分かりやすく、深さ 2 のフォルダを環境とみなす方式は環境の段を持たない構成で誤るため。付け方は `{環境名} / {account}` とし、パス表記と揃える。既に同じ接頭辞で始まる account（パス由来の初期値「prod / admin」など）には重ねない。チェックボックスの既定はオフ（書き出す内容をエントリの値どおりにする方が驚きが少ない）

### D3. マスターパスワードの再入力は 06 の `PasswordPromptDialog` を再利用し、照合結果をキャッシュしない

出典: SPEC.md『セキュリティ設計 > 実装上の規則』（QRエクスポート前の再入力）、『鍵の構成と処理手順』4、06 design D10

- 07 では再入力ダイアログを新たに作らない。06 が完全削除と「ゴミ箱を空にする」のために作る `PasswordPromptDialog`（02 の関数で KEK を導出して `wrappedKey` の展開で照合、照合中のスピナーと二重確定の防止、誤りで「パスワードが違います」、判定後に入力値を消す、03 のオーバーレイのスタックに積む）を、説明文と確定時の処理を引数で渡して呼ぶ
- 使う場所は QRエクスポート 3 モード、暗号化バックアップの書き出し、URI 一覧の書き出し、置き換えの確認の 6 か所。07 が用意するのは各場所の説明文（例:「QRコードを表示するには、マスターパスワードを入力してください」）と確定時の処理だけにする。確定時の処理はその 1 回の操作だけを進め、成功を後から参照できる状態（フラグや期限）を 07 側にも残さない
- 理由: 再入力の UI と照合を 06 と 07 で 1 つにし、判定方法と文言の食い違いを防ぐ。「一度通ったらしばらく省略」という状態を作らない
- 代替案: 07 専用の再入力ダイアログを作る（照合の実装が 2 つになり、片方だけ直る事故が起きるため不採用）。一定時間は再入力を省く（SPEC の「表示前に必ず」に反するため不採用）
- 【仮定】暗号化バックアップの書き出しと「置き換え」の確認にもマスターパスワードを求める。前者は、ロック解除中の画面に触れた第三者が自分のパスワードでバックアップを書き出して復号できれば、QRエクスポートの再入力が素通りされるため。後者は、全シークレットを失う操作であり、SPEC がゴミ箱の完全削除に再入力を求めているのと揃えるため

### D4. 1件表示・連続表示はストアの 1 スライスで持ち、タイマーで閉じる

出典: SPEC.md『QRエクスポート』のモード表、『UI設計 > 描画とタイマー』

- Zustand のストアに `qrExport: { mode: 'single' | 'sequence'; targets; index; labelOverrides; envPrefix; deadline } | null` を置く。QR の SVG は `targets[index]` と上書きラベルから毎回描き、DOM 以外に URI を残さない
- 1件表示・連続表示・`PasswordPromptDialog`・PNG 保存の確認・置き換えの確認は、03 が用意したオーバーレイのスタック（03 design D12）に積み、Esc では最上段だけを閉じる。トーストは 03 のトースト部品（文言・色・表示時間・任意のアクションを渡せる、03 design D16）を使う
- 1件表示は QR を最初に表示した時刻から 60 秒で閉じる。ラベル編集では延長しない。【仮定】連続表示は SPEC に時間の定めがないが、QR を出したまま放置されないよう「最後の操作から 60 秒」で閉じる（送り・ラベル編集・チェックボックスで延長）
- 【仮定】残り秒数を「あと N 秒で閉じます」と表示し、03 のアプリ共通 1 秒タイマーで更新する
- 【仮定】← → キーは、ラベルの入力欄にフォーカスがあるときは無視する（カーソル移動と衝突するため）。端では送らない（循環しない）
- 【仮定】連続表示中のラベル上書きと環境名オプションは、その連続表示を閉じるまで保持し、エントリを行き来しても残す
- 代替案: 1件表示もラベル編集で延長する（同じ QR を長く出せてしまうため不採用）

### D5. ファイル保存は Blob と `<a download>` に統一する

出典: SPEC.md『QRエクスポート』（`<a download>` で保存）、『セキュリティ設計 > 権限』

- `src/ui/download.ts` に `saveBlob(blob, filename)` を置き、`URL.createObjectURL` → 一時的な `<a download>` の `click()` → 次のタスクで `revokeObjectURL` を行う。PNG・バックアップ JSON・URI 一覧テキストで共通に使う。日付の文字列（`YYYYMMDD`、`YYYY-MM-DD`、ローカル時刻）は `src/core/` の純粋関数で作る
- 【仮定】PNG のファイル名は `totp-tree-qr-{issuer}-{account}.png`（issuer が空なら `totp-tree-qr-{account}.png`）。`\ / : * ? " < > |`、制御文字、空白は `_` に置き換え、全体を 100 文字以内に切る。ダウンロード履歴に残るが、issuer と account は秘密情報ではないため許容する
- 【仮定】PNG 保存の確認文言は「このPNGファイルには平文のシークレットが含まれます。ファイルを手に入れた人は誰でもコードを生成できます。保存しますか？」
- 「URIをコピー」は `navigator.clipboard.writeText` で行い、03 のトースト部品で「URIをコピーしました」を出す。URI 自体はトーストに出さない。08 のクリップボード自動消去はコードのコピーを対象としているため、URI のコピーを対象に含めるかは 08 の判断に委ねる
- 代替案: `chrome.downloads`（権限が増えるため不採用）、`showSaveFilePicker`（サイドパネルでの挙動が未確認で UI も増えるため不採用）

### D6. 印刷用シートは unlisted page と、ジョブ ID による一度限りの受け渡しで作る

出典: SPEC.md『実行コンテキストの責務』（印刷ページ）、『QRエクスポート』の受け渡しの段落、『メッセージ定義』（`GET_PRINT_JOB`）、『ディレクトリ構成と manifest』（`entrypoints/print/`）

- `entrypoints/print/index.html` と `main.ts` を作り、WXT の unlisted page として `print.html` に出す。【仮定】React を使わず素の DOM 操作で書く（画面が単純で、消去時に `document.body.replaceChildren()` で確実に全部消せるため）
- サイドパネルは `PrintJob = { exportedAt; items: { uri; path; issuer; account; nonStandard }[] }` を `jobId = crypto.randomUUID()` をキーにメモリ上の `Map` に置き、`chrome.tabs.create({ url: chrome.runtime.getURL('/print.html?job=' + jobId) })` で開く（`tabs.create` は `tabs` 権限なしで使える）
- 印刷ページは読み込み時に `GET_PRINT_JOB { jobId }` を送る。サイドパネルの受信側は 02 の送信元確認の補助関数（`isOwnSender` など）を使い、`sender.id === chrome.runtime.id` かつ `sender.url` が `chrome.runtime.getURL('/print.html')` で始まることを確かめ、自分の `Map` にジョブがあるときだけ応答してその場で削除する。ジョブを持たないサイドパネル（別ウィンドウ）は応答しない（`sendResponse` を呼ばず `true` も返さない）ので、持っている 1 つだけが答える。応答がなければ「印刷データがありません。サイドパネルからやり直してください」を出す
- 応答型 `PrintJobResponse = { ok: true; job: PrintJob } | { ok: false }` を `src/messaging/types.ts` に加える。`GET_PRINT_JOB` 自体は 02 の `Msg` に含まれている前提とし、なければここで加える。サービスワーカーの網羅チェックでは何もしない分岐として扱う
- 【仮定】受け取られないジョブは 60 秒で破棄する（タブが開けなかった場合に URI がメモリに残り続けないように）
- レイアウトは `@page { size: A4; margin: 10mm }`、12 件ごとに `section`（`break-after: page`）を作り、上部に注意書き、下に 3 列×4 行の固定高さのグリッドを置く。各枠に QR、パス、issuer、account、書き出し日時（`YYYY-MM-DD HH:mm`）、必要なら注記を入れる。`requestAnimationFrame` を 2 回待って描画を確定してから `window.print()` を呼ぶ
- 消去は `afterprint`、5 分の `setTimeout`、`VAULT_LOCKED` の受信の 3 経路で同じ関数を呼び、参照を捨てて「このタブを閉じてください」だけを残す
- 代替案: URL のクエリやハッシュで渡す（履歴に残るため不採用）。`chrome.storage.session` で渡す（必要以上に長く残り、SPEC の方式とも異なるため不採用）。サイドパネル内の iframe から印刷する（サイドパネルの幅と印刷の相性が悪く、SPEC がタブを指定しているため不採用）

### D7. ロック時は 02 の破棄処理に QRエクスポートとバックアップの状態を加える

出典: SPEC.md『セキュリティ設計 > ロック条件』の最後の段落

- 02 の `lockLocal()` が実行する `onLock` の破棄処理として、`qrExport` スライス、バックアップ画面の状態（選んだファイルの中身、入力中のパスワード、復号したボールト）、印刷ジョブの `Map`、未解放の Object URL の破棄を登録する（02 design の「後続 change は表示中の QR（07）などの破棄をここに登録する」に従う）。開いていたオーバーレイ（06 の `PasswordPromptDialog` を含む）は 03 のスタックごと降ろし、確定時の処理は呼ばれないまま破棄される
- 印刷ページは自分で `chrome.runtime.onMessage` を登録し、送信元を確かめたうえで `VAULT_LOCKED` を受けたら D6 の消去関数を呼ぶ
- 理由: ロックの経路（自動・画面ロック・手動）はすべて `VAULT_LOCKED` に集約されているので、受信側を足すだけで全経路に効く

### D8. 暗号化バックアップは保存ボールトの形から `wrappedKey` と `rev` を除き、バックアップ用パスワード由来の鍵で直接暗号化する

出典: SPEC.md『データモデル > 永続化形式』、『セキュリティ設計 > 鍵の構成と処理手順』、『実装フェーズと受け入れ基準 > Phase 7』

```jsonc
{
  "format": "totp-tree-backup",
  "version": 1,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64 16B>" },
  "data": { "iv": "<base64 12B>", "ct": "<base64>" },
  "exportedAt": 1765400000000
}
```

- `src/crypto/backupCrypto.ts` に `encryptBackup(vault, password, { iterations? })` と `decryptBackup(text, password)` を置く。鍵は 02 の `kdf.ts` で導出し、ゴミ箱を含む `Vault` の JSON を AES-GCM で暗号化する。`decryptBackup` は `Result<Vault, 'NOT_BACKUP' | 'DECRYPT_FAILED' | 'INVALID_CONTENT'>` を返し、UI はこの 3 種を spec の 3 つの文言に対応させる
- 【仮定】`format` は `totp-tree-backup` とし、保存ボールト（`totp-tree-vault`）と区別する。ストレージのダンプを誤って選んだときに明確に断れる。`rev` は保存先の外では意味がないので除き、復元時の表示用に平文の `exportedAt` を加える
- 【仮定】`additionalData` は `totp-tree:v1:backup` とする。SPEC が用途別の固定文字列で暗号文の取り違えを防いでいるのに合わせる
- 【仮定】復元時の形式検証: JSON として読める、`format` と `version === 1` が一致、`kdf.name === 'PBKDF2'`、`kdf.hash === 'SHA-256'`、`iterations` は 1 以上 10,000,000 以下の整数（悪意あるファイルでサイドパネルが固まるのを防ぐ上限）、`salt` が 16 バイト、`iv` が 12 バイト。ここで外れたら `NOT_BACKUP`。復号に失敗したら `DECRYPT_FAILED`。復号後は `schemaVersion === 1`、01 の `assertInvariants`、各エントリの `otp`（Base32 として正しい、algorithm・digits・period が範囲内）を確かめ、外れたら `INVALID_CONTENT`
- 【仮定】バックアップ用パスワードは 8 文字以上・2 回入力（マスターパスワードの規則に合わせる）。マスターパスワードと同じでもよい。入力欄の下に「このパスワードを忘れるとバックアップを復元できません」と出す
- テストでは SPEC.md『テスト計画』どおり反復回数を 1,000 に下げる
- 代替案: 保存ボールトと同じ 2 段構成（新しい DEK をバックアップ用の鍵で包む）にする（SPEC が `wrappedKey` なしを指定しており、ファイルにはパスワード変更の需要がないため不採用）。`totp-tree:v1:data` を流用する（用途の異なる暗号文を同じ AAD にしないため不採用）

### D9. 復元は `vaultRepo.mutate` を通し、「追加」の合成は `src/core/restore.ts` の純粋関数で行う

出典: SPEC.md『Phase 7』（置き換え／追加）、『データモデル > ツリーの不変条件』、『階層構造の編集操作 > 保存処理』『元に戻す・ゴミ箱』

- 流れ: ファイル選択（`<input type="file" accept=".json,application/json">`）→ バックアップ用パスワード → `decryptBackup` → 件数表示（フォルダ数、エントリ数。ゴミ箱の件数は括弧で添える）→「置き換え」か「追加」
- 置き換え: 確認ダイアログ（現在のエントリ数〔ゴミ箱を含む〕が失われること、バックアップのエントリ数、「先に現在のボールトのバックアップを書き出すことをおすすめします」）→ `PasswordPromptDialog` → `mutate(() => ok(backupVault))`。データ鍵・`wrappedKey`・`kdf` には触れないので、マスターパスワードは変わらない。`rev` が進むので、他ウィンドウは `onChanged` で読み直す
  - 【仮定】ゴミ箱も含めてバックアップの状態にそろえる（現在のゴミ箱は残さない）。「置き換え」の意味どおりの結果にし、失われる件数は確認ダイアログとマスターパスワードで明示的に承認させる。現在の項目を残したいときは「追加」を使う
  - 代替案: 現在の項目をゴミ箱へ移してから置き換える（2 つのボールトのゴミ箱が混ざり、復元先の `deletedFrom` も意味を失うため不採用）
- 追加: `mergeBackupAsFolder(current, backup, { folderName, newId, now })` が `Result<Vault, 'DEPTH_EXCEEDED'>` を返す。バックアップのルートの子（ゴミ箱を除く）をたどり、全ノードに `newId()` で新しい ID を振り直して `parentId` と `children` を対応付け、ルート直下の末尾に作った「復元 YYYY-MM-DD」フォルダの下に置く。名前・環境タグ・`otp`・issuer・account・メモ・`sourceOrigin`・`createdAt`・`lastUsedAt` はそのまま、`updatedAt` は `now` にする。最後に `assertInvariants` を通す。`mutate` の中で最新のボールトに適用するので、他ウィンドウの同時編集とも競合しない
  - ID を振り直す理由: 同じバックアップを同じボールトへ追加すると ID が衝突するため
  - 【仮定】階層の上限を超える場合（ゴミ箱以外に深さ 3 のフォルダがある）は追加を断る。代替案として、(a) 超えるフォルダを解除して中身を 1 段上げる案は、環境タグやグループ分けが失われ、本番の赤線が消えるなど誤コピーの危険があるため不採用。(b) 超える部分木だけを復元フォルダの外（ルート直下）へ名前に日付を付けて置く案は、SPEC の「1 つのフォルダにまとめる」から外れ、配置が散らばるため不採用。推奨構成（フォルダ 2 段 + エントリ）では起きないまれなケースなので、無損失で単純な拒否を選ぶ
  - 【仮定】バックアップのゴミ箱の項目は追加しない。現在のゴミ箱に混ぜると `deletedFrom` の意味がなくなるため。必要ならバックアップファイルから「置き換え」で取り出せる
  - 【仮定】重複シークレットは検出しない。追加分は復元フォルダの下にまとまるので見分けられ、04 の重複ダイアログを件数分出すのは煩雑なため
  - 【仮定】同名の「復元 YYYY-MM-DD」が既にあっても新しく作る（SPEC は同じ親での名前の重複を禁止していない）
  - 【仮定】追加後はそのフォルダを開き、「N件のエントリを「復元 2026-12-11」に追加しました」とトーストを出す。置き換え後はホームへ戻る
- 【仮定】復元はどちらのモードも「元に戻す」の対象にしない。置き換えの後は、06 が保持している直前のスナップショットを破棄する（残すと、元に戻すで置き換えより前の別の操作の状態に戻り、復元結果が消えるため）

### D10. otpauth URI 一覧は QRエクスポートと同じ規則で生成する

出典: SPEC.md『手動入力・一括取り込み・QRエクスポート > 一括取り込み』（1 行 1 URI、Authenticator 拡張の標準バックアップ形式）、『Phase 7』

- `src/core/uriList.ts` の `buildUriList(vault)` が、ルートから `collectExportTargets` でたどったエントリに `defaultLabel` と `buildOtpauth` を適用し、`'\n'` で連結して末尾に改行を 1 つ付ける。`text/plain;charset=utf-8`（BOM なし）で保存する
- 【仮定】ファイル名は `totp-tree-otpauth-YYYYMMDD.txt`。環境名オプションは付けず初期値のラベルだけにする（出力を決定的にするため）。issuer の初期値がサービスフォルダ名になるので、04 の「issuerごとにサービスフォルダを作る」で読み戻すとサービスの段が復元される
- 【仮定】警告文は「このファイルにはすべてのシークレットが平文で含まれます。ファイルを手に入れた人は誰でもコードを生成できます。移行が終わったら削除してください」
- 代替案: フォルダのパスを独自パラメータで URI に足す（04 は未知パラメータを無視するので読み戻しで使われず、他アプリでの扱いも不明なため不採用）

### D11. 起動点とログ

- 06 の行メニュー `RowMenu` の項目配列に、エントリは「QRコードで書き出し」、フォルダは「配下をQRで書き出し」→「1件ずつ表示」「印刷用シート」を加える。ヘッダーのメニュー（03）に「バックアップ」を加え、`src/ui/screens/Backup` を開く
- 書き出しの順序は「対象件数の確認（0 件ならその場で案内）→ `PasswordPromptDialog` → 表示または印刷前のオプション（環境名）→ 実行」に統一する
- URI・シークレット・パスワードは `console` に出さず、例外は 02 の伏字化ロガーを通す。復号失敗などのエラーは D8 の 3 種の固定文言だけを出す（SPEC.md『セキュリティ設計 > 実装上の規則』）

## Risks / Trade-offs

- [サイドパネルから `<a download>` で保存できない Chrome がある可能性] → Phase 7 の最初に実機のサイドパネルで PNG・JSON・TXT の保存を試す。保存できなければ、拡張のタブ（`print.html` と同じ unlisted page の仕組み）を開いてそこから保存する方式に切り替える
- [PNG・URI 一覧テキスト・印刷物は保存した時点で拡張の保護の外に出る] → 保存前の警告と再入力、ファイル名に秘密を含めないことまでを拡張の責任とし、保管と削除は README（08）で案内する
- [`afterprint` は印刷をキャンセルしても発火するので、キャンセル後は再び書き出しからやり直しになる] → 平文を早く消す方を優先して受け入れる
- [プリンタやドライバによって余白が変わり、3×4 が 1 枚に収まらない] → 寸法を mm で固定し、枠の高さに余裕を持たせる。手動確認リストの「PDF に保存してレイアウトが崩れていない」で確かめる
- [issuer に `:` を含むと、01 の解析規則（デコード後に最初の `:` で分割）で往復一致しない] → v1 では既知の制約とし、単体テストの生成器からも除く。認証アプリ側でも同じ問題が起きるため、利用者には issuer の編集で避けてもらう
- [置き換えは元に戻せない] → 件数を示した確認、マスターパスワードの再入力、事前バックアップの案内の 3 段で防ぐ
- [置き換えの流れでは PBKDF2 を 2 回（バックアップの復号と再入力）回すため 1〜2 秒待つ] → それぞれでスピナーを出す
- [複数ウィンドウのサイドパネルが `GET_PRINT_JOB` に同時に答える] → ジョブを持つパネルだけが応答する設計にし、2 ウィンドウを開いた状態の E2E で確かめる
- [コピーした URI がクリップボードに残る] → 08 の自動消去の対象に含めるかを 08 で判断してもらう。含めない場合も、README（08）で URI のコピー後は別の内容で上書きするよう案内する

## Migration Plan

- 保存データの形式変更はない。新しいストレージキーも作らない
- ロールバックは、メニュー項目・バックアップ画面・`print.html` を外すだけでよい。書き出したバックアップファイルは `format` と `version` を持つので、将来の版でも読める

## Open Questions

- 印刷用シートの 1 枠の具体的な寸法（QR は 40mm 前後を想定）は、実装時に印刷プレビューと実機のスマホでの読み取りやすさを見て決める。spec の 3 列×4 行は変わらない

### D12. QR の容量超過

D1 のバイトモード・誤り訂正 M の上限は ASCII URI で 2331 バイト。表示時は超過を案内してラベルの再編集と URI コピーを許し、PNG は保存させない。D6 のジョブ作成前に全対象を検査し、超過時は該当パスを示して印刷を中止する。入力制限、登録内容、URI 一覧は変更しない。
