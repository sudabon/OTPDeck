# Tasks

## 1. テスト基盤の準備

- [x] 1.1 開発時依存に `fast-check` と `@vitest/coverage-v8` を追加する。確認: `pnpm install` が成功し、`pnpm ls fast-check @vitest/coverage-v8` に両方が表示される
- [x] 1.2 Vitest の設定にカバレッジ（provider `v8`、対象 `src/core/**`、行カバレッジのしきい値 90%）を足し、`package.json` に `test:coverage` スクリプトを追加する。確認: `pnpm test:coverage` が起動し、`src/core/` のカバレッジ表が出力される
- [x] 1.3 `tests/unit/core/` のテストを Vitest の `node` 環境で実行するよう設定する。確認: `typeof window === 'undefined'` と `globalThis.crypto.subtle` が使えることを確かめる仮のテストが `pnpm test` で通る（確認後に削除してよい）

## 2. 型定義と不変条件の検査

- [x] 2.1 `src/core/types.ts` に SPEC.md『型定義』の型と定数（`ROOT_ID`、`MAX_FOLDER_DEPTH` など）、`Result`、`TreeError`、`ParseError`、`Base32Error`、`KeyCache` を design.md D2・D4・D6 のとおり定義する。確認: `pnpm typecheck` が通る
- [x] 2.2 `src/core/tree.ts` に `createEmptyVault` と、5 つの不変条件・ルートの存在・子の並びが存在するノードだけを指すことを調べる `checkInvariants` / `assertInvariants` を実装する。確認: `tree.test.ts` で、空のボールトが違反なしになり、各不変条件を 1 つずつ破ったボールト（親の子の並びにないノード、循環、深さ 4 のフォルダ、子を持つエントリ、子の並びに残ったゴミ箱のノード、ルートなし、存在しない子）がそれぞれ違反として報告される

## 3. Base32

- [x] 3.1 `src/core/base32.ts` に `normalizeBase32` を実装する（大文字化、空白文字とハイフンの除去、末尾の `=` の除去、文字種・長さ・端数ビットの検査）。確認: `base32.test.ts` で `jbsw y3dp-ehpk 3pxp` → `JBSWY3DPEHPK3PXP`、タブや改行の除去、`MZXW6===` → `MZXW6`、途中に `=` を含む入力のエラーが通る
- [x] 3.2 `decodeBase32` を実装する。確認: RFC 4648 第10節の 7 件をパディングあり・なしの両方で一致させ、`JBSW1!` が `INVALID_CHAR`、`MZ` が `NONZERO_TRAILING_BITS`、`MZX` が `INVALID_LENGTH` になるテストが通る
- [x] 3.3 `encodeBase32`（大文字、パディングなし）を実装する。確認: `f` → `MY`、`foobar` → `MZXW6YTBOI` のテストと、任意のバイト列で「エンコード → デコード」が元に戻る fast-check のテストが通る

## 4. TOTP

- [x] 4.1 `src/core/totp.ts` に `counterAt` と `secondsRemaining` を実装する。確認: `totp.test.ts` で、周期 30 秒の Unix 秒 29.999 がカウンタ 0・残り 1 秒、Unix 秒 30 がカウンタ 1・残り 30 秒、Unix 秒 20000000000 のカウンタが `666666666n` になる
- [x] 4.2 Web Crypto の HMAC で `totp` を実装する。確認: RFC 6238 Appendix B の 18 件（正誤表 EID 2866 の鍵）がすべて一致し、6 桁 `287082`・7 桁 `4287082`、先頭ゼロの `081804`、周期 60 秒で Unix 秒 0 と 59 が `282760`、周期 30 秒で Unix 秒 29 が `282760`・30 が `996554` になり、不正なシークレットで reject するテストが通る
- [x] 4.3 第 3 引数の `KeyCache` を使った鍵の再利用を実装する。確認: 同じ `OtpParams` オブジェクトで 2 回呼ぶと `crypto.subtle.importKey` が 1 回だけ呼ばれ、別のオブジェクトでは新たに呼ばれ、キャッシュの有無でコードが変わらないことをスパイで確かめるテストが通る

## 5. otpauth URI

- [x] 5.1 `src/core/otpauth.ts` に `parseOtpauth` の正常系を実装する（前後の空白の除去、正規表現での分解、ラベルの分割、issuer パラメータの優先、既定値、未知パラメータの無視）。確認: `otpauth.test.ts` で SPEC.md の解析ケース表の正常系 4 件と、`image` を含む URI、大文字の `OTPAUTH://TOTP/` と前後の改行を含む URI のテストが通る
- [x] 5.2 解析のエラー種別と検査順を実装する。確認: `MISSING_SECRET`、`INVALID_SECRET`、`INVALID_ALGORITHM`（`MD5`）、`INVALID_DIGITS`（`10`）、`INVALID_PERIOD`（`0`・`-30`・`1.5`・`abc`）、`UNSUPPORTED_TYPE`（`hotp`）、`NOT_OTPAUTH`（`https://example.com`）、`INVALID_LABEL`（`%E0%A4`）のテストが通り、複数の誤りを含む URI が design.md D5 の順で最初の種別を返し、エラーオブジェクトにシークレットが含まれないことを確かめる
- [x] 5.3 `buildOtpauth` を実装する。確認: issuer `ACME Co`・account `john@example.com` の例で、`otpauth://totp/` で始まり、`issuer=ACME%20Co`・`algorithm=SHA1`・`digits=6`・`period=30` を含み、正規化後 `MZXW6` のシークレットで `=` を含まないテストが通る
- [x] 5.4 往復一致のプロパティテストを書く。確認: spec の条件（前後に空白がなく空でない issuer・account、issuer は `:` を含まない、issuer なしなら account も `:` を含まない）を満たす任意の入力で「生成 → 解析」が元の値に戻る fast-check のテストが通る

## 6. ツリー: 参照と作成・更新の操作

- [x] 6.1 参照用の `isOnTree`、`getPath`、`folderDepth`、`subtreeFolderHeight`、`countEntries`、`listTrash` を実装する。確認: ルート > `サービスA` > `prod` > `admin` のパスが `サービスA`・`prod` になり、直下にエントリ 2 つと子フォルダにエントリ 1 つを持つフォルダの配下のエントリ数が 3 になり、ゴミ箱のノードとその配下が数えられないテストが通る
- [x] 6.2 操作の共通部品（`ctx` の `now`・`genId`、ID の重複除去と子孫の除外、名前の前後空白除去と空の拒否、挿入位置の丸め、design.md D7 のエラー優先順位、コピーオンライト）を実装する。確認: 以降のテストで入力のボールトを再帰的に凍結して呼び出し、例外が出ないこと（書き換えがないこと）と、失敗時に返り値が `ok: false` で元のボールトと深い比較で等しいことを共通のヘルパーで検査する
- [x] 6.3 `createFolder` を実装する。確認: ルートの末尾への作成、位置 0 での作成、作成時の環境タグ指定、同名フォルダの作成成功、`  prod  ` が `prod` になること、深さ 3 のフォルダの中への作成が `DEPTH_EXCEEDED`、エントリを親にすると `INVALID_TARGET`、ゴミ箱のフォルダを親にすると `NOT_FOUND` になるテストが通る
- [x] 6.4 `addEntry`（SPEC.md の操作一覧にない追加操作。04 の取り込みと 07 のバックアップからの復元が使う）を実装する。確認: 位置省略で末尾（`admin`・`readonly`）、位置 1 の指定で `admin`・`ops`・`readonly`、範囲外の位置が近い端に丸まること、深さ 3 のフォルダへの追加の成功（エントリの深さ 4）、存在しない親とゴミ箱のフォルダを親にした `NOT_FOUND`、エントリを親にした・空の名前の `INVALID_TARGET`、追加したエントリが最終使用時刻を持たないことのテストが通る
- [x] 6.5 `rename`、`reorder`、`setEnvTag`、`updateEntry` を実装する。確認: 名前変更と空白だけの名前の `INVALID_TARGET`、ルートの名前変更の `INVALID_TARGET`、`a`・`b`・`c` の位置 0 → 2 で `b`・`c`・`a`、範囲外の並べ替え元の `INVALID_TARGET`、タグの設定と解除、エントリ・ルートへのタグの `INVALID_TARGET`、account だけの更新、issuer を「なし」に戻す更新、フォルダの更新の `INVALID_TARGET`、`lastUsedAt` だけの更新で `updatedAt` が変わらないテストが通る

## 7. ツリー: 構造を変える操作

- [x] 7.1 `move` を実装する。確認: エントリの別フォルダへの移動（親の更新を含む）、`x`・`y` へ `a`・`b` を位置 1 で移動して `x`・`a`・`b`・`y`、自分自身・子孫への移動の `CYCLE`、エントリを移動先にした `INVALID_TARGET`、ルートを含めた `INVALID_TARGET`、子フォルダを持つ深さ 1 のフォルダを深さ 2 のフォルダへ移動した `DEPTH_EXCEEDED`、存在しない ID の `NOT_FOUND`、祖先と子孫を同時に指定したときに子孫が祖先と一緒に動くテストが通る
- [x] 7.2 `wrapInNewFolder` を実装する。確認: `a`・`b`・`c`・`d` で `c`・`b` をまとめて親が `a`・`prod`・`d`、`prod` が `b`・`c` になり、親が異なると `NOT_SAME_PARENT`、深さ 3 のフォルダの子をまとめると `DEPTH_EXCEEDED`、空の一覧・ルート・空の名前が `INVALID_TARGET` になるテストが通る
- [x] 7.3 `dissolveFolder` を実装する。確認: `x`・`F`・`y`（`F` の子は `a`・`b`）で `F` を解除すると `x`・`a`・`b`・`y` になり、`a`・`b` の親が更新され `F` がボールトから消え、空のフォルダの解除が成功し、エントリ・ルートの解除が `INVALID_TARGET` になるテストが通る

## 8. ツリー: ゴミ箱の操作

- [x] 8.1 `trash` を実装する。確認: エントリ 2 つを持つフォルダをゴミ箱に入れると親の子の並びから消え、`deletedAt`・`deletedFrom` が記録され、配下が保持されたままツリー上から外れ、ゴミ箱のノードとその配下の名前変更が `NOT_FOUND`、ルートが `INVALID_TARGET` になるテストが通る
- [x] 8.2 `restore` を実装する。確認: 元の親の末尾への復元、元の親が完全削除済み・ゴミ箱にあるときのルート末尾への復元、元の親がより深い位置へ移動されて深さ 4 になるときのルート末尾への復元、ツリー上のノードの復元の `INVALID_TARGET` のテストが通る
- [x] 8.3 `purge` と `emptyTrash` を実装する。確認: ゴミ箱のフォルダを配下ごと完全削除した後にその ID が `NOT_FOUND` になり、ツリー上のノードの完全削除が `INVALID_TARGET`、ゴミ箱を空にするとゴミ箱のノード 2 つと配下が消えてツリー上のノードが変わらず、空のゴミ箱で成功して内容が変わらないテストが通る

## 9. ツリー: ランダム操作列での不変条件

- [x] 9.1 `tests/unit/core/tree.property.test.ts` に、全編集操作（作成・追加・名前変更・並べ替え・移動・まとめる・解除・タグ設定・詳細更新・ゴミ箱・復元・完全削除・ゴミ箱を空にする）をランダムな引数で並べた操作列を、空のボールトから適用する fast-check のテストを書く（連番の `genId` と単調増加の `now` を使う）。確認: 各操作の後で `checkInvariants` が空、失敗した操作の前後でボールトが深い比較で等しいことが、500 回以上の実行で通る
- [x] 9.2 生成器の偏りを確かめる。確認: `fc.statistics` などで、成功と各エラー種別の両方が出ていること、深さ 3 のフォルダとゴミ箱のノードを含む状態に到達していることをテストの出力で確認する

## 10. 横断検索

- [x] 10.1 `src/core/search.ts` に AND 検索を実装する（ツリー上のエントリだけを対象にし、パスを結果に含める）。確認: `search.test.ts` で `a pr adm` が `サービスA / prod / admin` に一致してパスが返り、`adm stg` が一致せず、`acme john` が account・issuer に一致し、`ADMIN` が `Admin` に一致し、フォルダ `ab` のエントリ `cd` が `bc` に一致せず、空・空白だけの検索語が空の結果になり、ゴミ箱のエントリとゴミ箱のフォルダ配下のエントリが含まれないテストが通る
- [x] 10.2 結果の並び順を実装する。確認: エントリ名の前方一致（`admin`）が部分一致（`admin-tools` 配下の `viewer`）より前、同順位は最終使用時刻の新しい順で未使用が最後、それも同じならツリーの表示順になるテストが通る

## 11. 環境タグ

- [x] 11.1 `src/core/envTag.ts` に `effectiveEnvTag` を実装する。確認: `envTag.test.ts` で、最も近い祖先のタグの継承、より近い祖先の優先、フォルダ自身のタグ、タグなし、`prod` から `stg` のフォルダへ移動した後の `stg`、タグ付きフォルダを解除した後に子が新しい祖先のタグになるテストが通る
- [x] 11.2 `suggestEnvTag` を実装する。確認: spec の表（`Production`・`PRD`・`api-prod`・`本番環境` → `prod`、`Staging`・`stage`・`stage.example.com`・`UAT`・`検証` → `stg`、`local`・`sandbox_01`・`開発用` → `dev`）、語全体での一致のため `backstage`・`device`・`products`・`latest`・`admin` が「なし」、`prod-stg` が `prod` になり、`other` を返さないテストが通る

## 12. 品質基準と受け入れ確認

- [x] 12.1 `src/core/` が chrome API・React・WXT に依存していないことを確かめる。確認: `pnpm lint` が通り、`grep -rnE "chrome\.|browser\.|from ['\"](react|wxt)" src/core` が何も出力しない
- [x] 12.2 `src/core/` の行カバレッジを確かめる。確認: `pnpm test:coverage` が成功し、`src/core/` の行カバレッジが 90% 以上と表示される
- [x] 12.3 `pnpm typecheck` / `pnpm test` / `pnpm build` が通る。確認: 3 つのコマンドがいずれも終了コード 0 で終わり、テストのログに失敗・スキップがない
- [x] 12.4 Phase 1 の受け入れ基準を満たす。確認: SPEC.md『TOTP生成と otpauth URI の仕様』のテストベクタ（RFC 4648、RFC 6238 の 18 件、otpauth 解析ケース 9 件）が全件通り、ランダムな編集操作列で不変条件が崩れないことを fast-check で確認でき、`src/core/` の行カバレッジが 90% 以上であることを、テストとカバレッジの出力で確かめる
