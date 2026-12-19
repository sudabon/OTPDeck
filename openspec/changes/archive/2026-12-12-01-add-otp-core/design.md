# Design

## Context

- 動機は proposal.md の Why を参照。要求は `specs/otp-generation`、`specs/vault-tree`、`specs/entry-search`、`specs/env-tags` を参照する
- 前提の `00-scaffold-extension` で、WXT + TypeScript strict + Vitest の雛形と、`src/core/` から chrome API と React を import できなくする ESLint の `no-restricted-imports` が入っている（SPEC.md『ディレクトリ構成と manifest』『Phase 0: 雛形』）
- このコアロジック層はサイドパネルのメモリ上でだけ復号済みのシークレットを扱う前提で動く（SPEC.md『実行コンテキストの責務』）。保存・暗号化は `02-add-encrypted-vault`、表示は `03-add-browse-ui`、編集 UI とゴミ箱画面は `06-add-hierarchy-editing` の担当で、ここでは純粋関数と型だけを提供する
- 実行時依存は増やさない方針で、TOTP と Base32 は自前実装し RFC のテストベクタで検証する（SPEC.md『設計原則』2）
- テストは Node 20 以降の `globalThis.crypto.subtle` をそのまま使い、暗号と TOTP をモックしない（SPEC.md『単体テスト(Vitest)』）

## Goals / Non-Goals

**Goals:**

- `src/core/` を、chrome API・React・DOM に依存せず Node でもブラウザでも同じに動く純粋ロジックとして実装する
- 後続の change がそのまま使える安定した型（`Vault`、`TreeNode`、`OtpParams`、`Result`、エラー種別）と関数の形を決める
- RFC テストベクタの全件一致、fast-check による往復一致とランダム操作列での不変条件の維持、`src/core/` の行カバレッジ 90% 以上を自動テストで示す

**Non-Goals:**

- 画面表示（コードの区切り表示、残り時間のリング、バッジの色、検索結果のハイライト、トースト）
- 「元に戻す」の履歴保持、保存のデバウンス、`vaultRepo.mutate` による排他（SPEC.md『元に戻す・ゴミ箱』『保存処理』。06 と 02 の担当）
- 取り込み時の初期値推定（issuer に一致する既存フォルダの探索など）や重複チェック（04 の担当）
- HOTP、Steam Guard、`otpauth-migration://`

## Decisions

### D1. モジュール構成と純粋性

出典: SPEC.md『ディレクトリ構成と manifest』『Phase 1: コアロジック』

`src/core/` に `types.ts`（型と定数、`Result`）、`base32.ts`、`totp.ts`、`otpauth.ts`、`tree.ts`、`search.ts`、`envTag.ts` を置く。使ってよいのは ECMAScript 標準と `globalThis.crypto`（`subtle` と `randomUUID`）だけとする。単体テストは `tests/unit/core/` に置き、Vitest の `node` 環境で実行して DOM や chrome API への依存がないことを実行時にも確かめる。

- 採用理由: SPEC.md の構成そのままで、後続の change が参照する場所が明確になる。`node` 環境で通ることが「UI に依存しない」ことの実証になる
- 代替案: `Result` を独立ファイル `result.ts` に置く案は、SPEC.md の構成にないファイルを増やすだけなので採らない

### D2. 結果とエラーの表し方

出典: SPEC.md『階層構造の編集操作』（`Result<Vault, TreeError>`）、『保存処理』（`next.ok` / `next.value`）、『TOTP生成と otpauth URI の仕様』（`Result<ParsedOtp, ParseError>`）

- `type Result<T, E> = { ok: true; value: T } | { ok: false; error: E }` とする。`mutate` の擬似コードが `next.ok` と `next.value` を参照しているのに合わせる
- `TreeError = { code: 'NOT_FOUND' | 'DEPTH_EXCEEDED' | 'CYCLE' | 'INVALID_TARGET' | 'NOT_SAME_PARENT'; nodeId?: NodeId }`。`nodeId` は原因になったノードで、06 の UI が無効理由を出すときに使える
- `ParseError = { code: 'NOT_OTPAUTH' | 'UNSUPPORTED_TYPE' | 'INVALID_LABEL' | 'MISSING_SECRET' | 'INVALID_SECRET' | 'INVALID_ALGORITHM' | 'INVALID_DIGITS' | 'INVALID_PERIOD' }`
- Base32 の失敗は `Base32Error = { code: 'INVALID_CHAR' | 'INVALID_LENGTH' | 'NONZERO_TRAILING_BITS' }` とし、otpauth 解析ではいずれも `INVALID_SECRET` に写す
- エラーと例外のメッセージにシークレットや URI 全体を含めない（ログやトーストへの漏れを防ぐ）
- 採用理由: 失敗経路が型に現れ、呼び出し側が分岐を書き忘れにくい。`code` をオブジェクトに包むと、後から文脈情報を足しても既存の分岐が壊れない
- 代替案: 例外を投げる案は、SPEC.md の `Result` と食い違い、`mutate` での「失敗なら保存しない」が書きにくくなるので採らない。文字列リテラルだけで表す案は、`nodeId` のような文脈を足すと破壊的変更になるので採らない

### D3. Base32

出典: SPEC.md『Base32(`src/core/base32.ts`)』『型定義』（`OtpParams.secret` のコメント）

- `normalizeBase32(input): Result<string, Base32Error>` が「大文字化 → 空白文字（`\s`）とハイフンを除去 → 末尾の `=` の連続を除去 → 文字種・長さ・端数ビットの検査」を行い、`decodeBase32` と `encodeBase32`（大文字、パディングなし）を提供する。デコードは 5 ビットずつバッファに積んで 8 ビットごとに取り出す
- 採用理由: 正規化と検証を 1 か所にまとめると、otpauth 解析・手動取り込み（04）・エントリ更新（06）が同じ規則を使える
- 代替案: 端数ビットや長さを気にしない寛容なデコーダは、1 文字の打ち間違いを素通しして「コードが合わない」問題を後で起こすので採らない。外部ライブラリは設計原則 2 により採らない

### D4. TOTP

出典: SPEC.md『TOTP(`src/core/totp.ts`)』『描画とタイマー』

- `totp(p, nowMs, keyCache?)`、`counterAt(period, nowMs): bigint`、`secondsRemaining(period, nowMs): number` を SPEC.md のシグネチャどおりに提供する
- 浮動小数の誤差を避けるため、先に `secs = Math.floor(nowMs / 1000)` を整数で求め、カウンタは `BigInt(Math.floor(secs / period))`、残り秒数は `period - (secs % period)` とする。メッセージは `DataView.setBigUint64(0, counter, false)` で作る
- HMAC は `crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign'])` と `sign` を使い、`SHA1` → `SHA-1` のように名前を対応させる。鍵は取り出し不可で作る
- `KeyCache` は `WeakMap<OtpParams, Promise<CryptoKey>>` とする。core はモジュール内にキャッシュの状態を持たず、呼び出し側（03）がキャッシュを作って `totp` の第 3 引数に渡す。エントリごとに `OtpParams` が 1 つあるので、実質的にエントリごとの鍵キャッシュになる（03 の「外からエントリごとの鍵キャッシュを渡し、ロック時に破棄する」前提と一致する）。エントリ更新で `OtpParams` は新しいオブジェクトに置き換わる（D7 のコピーオンライト）ので、古い鍵は自動で参照されなくなる。ロック時は 03 の UI が WeakMap ごと捨てる
- シークレットが Base32 として不正なら `totp` は reject する。保存前に正規化・検証済みであることが前提のため、これはプログラムの誤りとして扱う
- 採用理由: キャッシュのキーにシークレット文字列を使わないので、メモリ上にシークレットの複製を増やさず、明示的な無効化も要らない
- 代替案: エントリ ID をキーにする `Map` は、シークレット変更時の無効化を呼び出し側に強いるので採らない。キャッシュなしは、毎秒の再描画で `importKey` が繰り返されるので採らない

### D5. otpauth URI の解析と生成

出典: SPEC.md『otpauth URI(`src/core/otpauth.ts`)』『テストベクタ』

- 解析: 入力を `trim` し、`/^otpauth:\/\/(totp|hotp)\/([^?]*)(?:\?(.*))?$/i` で分解する（`new URL()` は使わない）。クエリは `URLSearchParams` で読み、同じ名前のパラメータが複数あれば最初の値を使う。検査の順は `NOT_OTPAUTH` → `UNSUPPORTED_TYPE` → `INVALID_LABEL` → `MISSING_SECRET` → `INVALID_SECRET` → `INVALID_ALGORITHM` → `INVALID_DIGITS` → `INVALID_PERIOD` とし、複数の誤りがあっても結果が決まるようにする
- `digits` と `period` は `/^\d+$/` に一致する 10 進表記だけを受け付け、`Number.isSafeInteger` で範囲を確かめる
- 結果は `ParsedOtp = { otp: OtpParams; issuer?: string; account?: string }` とする
- 生成: `buildOtpauth(p, { issuer?, account? })` はラベルとクエリ値を `encodeURIComponent` で符号化し（空白は `%20`）、パラメータを `secret`、`issuer`（あれば）、`algorithm`、`digits`、`period` の順に並べる。`algorithm`・`digits`・`period` は既定値でも省略しない
- 採用理由: `new URL()` を避けるのは SPEC.md のとおり非特別スキームの解釈差を避けるため。生成側で既定値も明示すると、スマホの認証アプリ（07 の QRエクスポート先）が既定値を独自に解釈する余地がなくなり、増える長さは数十バイトで QR の版にほぼ影響しない。空白を `+` ではなく `%20` にするのは、`+` をそのまま表示するアプリがあるため
- 代替案: 既定値のパラメータを省略して QR を小さくする案は、上の互換性の理由で採らない。issuer に `:` を含む場合も往復一致させるため「issuer パラメータと一致するラベルの接頭辞を issuer とみなす」規則を解析に足す案は、SPEC.md の解析規則から外れ、実例もほぼないため v1 では採らない（Risks 参照）

### D6. データモデル

出典: SPEC.md『データモデル』『型定義(`src/core/types.ts`)』

- 型は SPEC.md の `types.ts` をそのまま採る（`NodeId`、`ROOT_ID = 'root'`、`MAX_FOLDER_DEPTH = 3`、`Algorithm`、`EnvTag`、`OtpParams`、`FolderNode`、`EntryNode`、`TreeNode`、`Vault`）。ノードを ID で引く正規化した `Record` と、表示順を表すフォルダの `children` 配列で表す
- `createEmptyVault(ctx?)` はルートだけのボールトを返す。ルートの名前は表示に使わないので空文字列とし（パンくずの「ホーム」は UI の文言）、名前の検査の対象外とする
- ゴミ箱のノードは `deletedAt` と `deletedFrom` を持ち、`parentId` は削除時の親のまま残す（SPEC.md のコメント「ルートのみ null」を守る）
- 採用理由: ID 引きが O(1) で、移動はポインタの付け替えだけで済み、暗号化前の JSON 化（02）もそのまま行える
- 代替案: 子オブジェクトを入れ子にした木は、移動のたびに深いコピーが要り、ID 引きも全走査になるので採らない

### D7. ツリー操作の共通方式

出典: SPEC.md『ツリーの不変条件』『操作一覧』『保存処理』

- 関数: `createFolder`、`addEntry`、`rename`、`reorder`、`move`、`wrapInNewFolder`、`dissolveFolder`、`setEnvTag`、`updateEntry`、`trash`、`restore`、`purge`、`emptyTrash`。参照用に `getPath`、`folderDepth`、`countEntries`、`isOnTree`、`listTrash`、不変条件の検査に `checkInvariants(v): InvariantViolation[]` と、違反があれば例外を投げる `assertInvariants(v)` を置く
- SPEC.md のシグネチャ（`createFolder(v, parentId, name, index?)` など）を先頭の引数としてそのまま保ち、最後に省略可能な `ctx: { now?: number; genId?: () => NodeId }` を足す。省略時は `Date.now()` と `crypto.randomUUID()` を使う。新しいノードの ID を呼び出し側が知る必要があるとき（作成直後にそのフォルダを開くなど）は `genId` で渡す
- SPEC.md の操作一覧にない `addEntry(v, parentId, init, index?, ctx?)` を足す。`init` は名前・`OtpParams`・任意の issuer・account・メモ・取り込み元のオリジンで、04（取り込み）と 07（バックアップからの復元）が呼ぶ（理由は D11）
- `restore` と `purge` は `trash` と同じく ID の配列を受け、指定した順に処理する
- 各操作は「すべての前提条件を検査 → 新しいボールトを組み立てる」の 2 段で書き、検査を通るまで何も作らない。これで失敗時に部分的な変更が起こらない
- コピーオンライト: `nodes` の `Record` を浅くコピーし、変わるノードだけ新しいオブジェクトにする（構造共有）。渡されたボールトは書き換えない。06 の「元に戻す」は直前のボールトを参照で持つだけで済む
- エラーの優先順位は `NOT_FOUND` → `INVALID_TARGET` → `NOT_SAME_PARENT` → `CYCLE` → `DEPTH_EXCEEDED` とする
- ID の配列は重複を除き、別の指定ノードの子孫は除いてから処理する
- 深さは `folderDepth(id)`（ルートは 0）と、フォルダ配下のフォルダの段数 `subtreeFolderHeight(id)`（自身を 1 と数え、エントリは数えない）で判定し、フォルダ F を T の中へ置けるのは `folderDepth(T) + subtreeFolderHeight(F) <= 3` のときとする
- `updatedAt` は内容が書き換わるノード（名前・タグ・詳細の変更、親の変更、`children` が変わったフォルダ）で `now` に更新する。ただし `updateEntry` の変更が `lastUsedAt` だけのときは更新しない（コピーのたびに「更新」扱いにしないため）
- 採用理由: SPEC.md の関数名とシグネチャを保ったまま、時刻と ID の生成を差し替えられるので、fast-check の実行が決定的になる
- 代替案: `now` を必須引数にする案は、SPEC.md のシグネチャを崩し UI 側の呼び出しが冗長になるので採らない。Immer などで不変更新する案は、実行時依存を増やすので採らない

### D8. 検索

出典: SPEC.md『検索』

- `search(v, query): SearchHit[]`、`SearchHit = { entry: EntryNode; path: string[] }`。ルートから深さ優先でツリー上のエントリだけを集め、「パスの各名前、エントリ名、account、issuer」を空白で連結して `toLowerCase()` した文字列に、`query.toLowerCase().split(/\s+/)` の空でない各語が含まれるかを調べる
- 並び順は（エントリ名がいずれかの語で始まるか、`lastUsedAt` の降順で未使用は最後、深さ優先の出現順）をキーにした比較で決める
- 一致箇所のハイライトは 03 が表示文字列に対して行うので、ここでは一致位置を返さない
- 採用理由: エントリ数は数百件規模を想定しており、キー入力ごとの線形走査で十分速い。空白で連結すると、語は空白を含まないので項目をまたいだ一致が起こらない
- 代替案: Fuse.js などのあいまい検索は、SPEC.md の AND 部分一致と結果が変わり、実行時依存も増えるので採らない。事前に索引を作る案は、編集のたびに作り直しが要り、この規模では利点がないので採らない

### D9. 環境タグ

出典: SPEC.md『階層ラベルと環境タグ』

- `effectiveEnvTag(v, id): EnvTag | undefined` はノード自身（フォルダのとき）から `parentId` をたどり、最初に見つかった `envTag` を返す。タグは保存せず毎回求めるので、移動・解除・まとめるの後も常に正しい
- `suggestEnvTag(name): EnvTag | undefined` は名前を小文字化し、英字のキーワードは `/[^a-z0-9]+/` で区切った語との語全体での一致（`stage` は一致、`backstage` は一致しない）、日本語のキーワード（本番・検証・開発）は部分一致で調べ、`prod` → `stg` → `dev` の順に最初に一致したタグを返す。04 がホスト名（`stage.example.com` など）から環境を推す用途にも、語全体での一致の前提のままそのまま使える
- 推定はボールトを変更しない。提案を採用するかは UI（04・06）が決め、採用したら `createFolder` の `envTag` か `setEnvTag` で設定する
- 採用理由: SPEC.md の `prod|production|...` を部分一致で読むと、`backstage`（stage）、`device`（dev）、`products`（prod）、`aqua`（qa）、`latest`（test）のような誤提案が出る。語単位にすると誤提案が減り、`api-prod` や `sandbox_01` のような区切りのある名前は拾える。複数一致で `prod` を優先するのは、本番の警告を出し損ねるほうが害が大きいため
- 代替案: 部分一致は上の誤提案のため採らない。`myProd` のようなキャメルケースを分割する案は、規則が複雑になる割に利点が小さいので採らない

### D10. テストと品質基準

出典: SPEC.md『Phase 1: コアロジック』受け入れ基準、『単体テスト(Vitest)』

- テストファイル: `base32.test.ts`、`totp.test.ts`、`otpauth.test.ts`、`tree.test.ts`、`tree.property.test.ts`、`search.test.ts`、`envTag.test.ts`（`tests/unit/core/`）
- テストベクタ: RFC 4648 第10節（パディングあり・なし）、RFC 6238 Appendix B の 18 件（正誤表 EID 2866 の鍵）、otpauth 解析ケースの表を、spec のシナリオどおりにテーブル駆動で書く
- fast-check: (1) 任意のバイト列で Base32 の往復、(2) spec の条件を満たす任意の OTP パラメータ・issuer・account で otpauth の往復、(3) ツリーのランダム操作列。(3) は操作の種類と「既存ノードの一覧の何番目を使うか」を表す整数の組を生成し、存在しない ID も一定割合で混ぜる。各操作の後に `checkInvariants` が空であること、失敗した操作では返り値が `ok: false` で元のボールトと深い比較で等しいことを確かめる。`ctx` には連番の `genId` と単調増加の `now` を渡して再現可能にする
- 不変性: テストでは入力のボールトを再帰的に `Object.freeze` してから操作を呼び、書き換えがあれば例外で検出する
- カバレッジ: `@vitest/coverage-v8` を開発時依存に加え、Vitest の設定で `src/core/**` の行カバレッジのしきい値を 90% にする。しきい値を下回ると `pnpm test:coverage` が失敗する
- import 制限: 00 で設定した ESLint のルールを `pnpm lint` で確かめる
- 採用理由: 受け入れ基準をすべてコマンドの成否で判定できる
- 代替案: `fc.commands` によるモデルベーステストは、比較用のモデルを別に書く手間に見合わないため、不変条件の検査で代える

### D11. 仮定（SPEC.md に明記がない細部）

| 項目 | 決めた内容 | 理由 |
| --- | --- | --- |
| Base32 の `=` | 末尾の連続だけを除去し、途中の `=` は不正文字とする | 『Base32』節の「末尾の `=`」に従う。型定義のコメント「'=' を除去」より具体的なため |
| Base32 の空白 | `\s` に一致する文字（スペース・タブ・改行など）を除去する | 貼り付け時の改行やタブも許容するため |
| Base32 の長さ | 文字数を 8 で割った余りが 1・3・6 の入力はエラー | RFC 4648 のエンコードで生じない長さで、打ち間違いの検出になる |
| 残り秒数 | `period - (経過整数秒 mod period)` で 1〜period の整数 | タイマーが 1 秒刻みのため（SPEC.md『描画とタイマー』） |
| otpauth の入力 | 前後の空白を除いてから解析する | 改行付きで貼り付けられることが多いため |
| otpauth の空の値 | 空の `secret` は `MISSING_SECRET`。空の `issuer` パラメータは指定なし扱い。空の issuer・account は「なし」 | 空の値に意味を持たせないため |
| otpauth の壊れたラベル | パーセントエンコードが壊れていれば `INVALID_LABEL` | `decodeURIComponent` の例外を種別付きのエラーにするため |
| otpauth の他の種別 | `otpauth://` の `totp`・`hotp` 以外の種別と `otpauth-migration://` は `NOT_OTPAUTH` | SPEC.md の正規表現どおり |
| エラー種別の追加 | `INVALID_ALGORITHM`・`INVALID_PERIOD`・`INVALID_LABEL` を足す | SPEC.md の表は代表例で、範囲外の各ケースを区別するため |
| エントリの追加 | `addEntry` を編集操作に含める（親はツリー上のフォルダで深さは問わない。親がない・ツリー上にないと `NOT_FOUND`、親がエントリ・名前が空だと `INVALID_TARGET`） | SPEC.md の操作一覧にないが、取り込み（04）とバックアップからの復元（07）が、不変条件を保ったままフォルダ内の指定位置にエントリを作る手段を必要とするため。ランダム操作列のテストでエントリを生む操作としても要る |
| 名前 | 前後の空白を除いて保存し、空なら `INVALID_TARGET`（作成・追加・名前変更・まとめる・詳細更新） | SPEC.md の「空文字不可」を全操作にそろえ、エラー種別は既存の 5 種に収めるため |
| ゴミ箱のノードへの操作 | 復元・完全削除以外では `NOT_FOUND` | ツリー上にないノードを編集できないようにするため |
| 位置の範囲外 | 挿入位置は近い端に丸める。並べ替え元の範囲外は `INVALID_TARGET` | 挿入は DnD の端のずれを吸収し、並べ替え元は対象の取り違えを検出するため |
| 複数移動の順 | `move` は指定した順、`wrapInNewFolder` は元の表示順 | `move` は呼び出し側が順を決め、まとめるは見た目を保つため |
| 復元の位置 | 元の親（またはルート）の末尾 | 位置を覚えておくと、その後の編集で意味を失うため |
| ルートの環境タグ | 設定できない（`INVALID_TARGET`） | ルートは一覧に行として出ず、全エントリに気づかないうちにタグが付くのを防ぐため |
| フォルダ解除と環境タグ | 解除したフォルダのタグは子へ引き継がない | 解除は「その段の区別が不要になった」操作であるため（SPEC.md の使い方の例） |
| ツリーと OTP パラメータ | ツリー操作はシークレット等の妥当性を検査しない | 検証は otp-generation の正規化を呼び出し側（04・06）が先に行う。ツリーのエラー種別を構造の問題に限るため |
| 検索の前方一致 | エントリ名がいずれかの語で始まれば上位 | SPEC.md の例「a pr adm」では最後の語がエントリ名に当たるため、語の位置で限定しない |
| 空の検索語 | 結果は空 | 検索欄が空の間は一覧画面を出すため（SPEC.md『画面一覧』） |
| 検索の正規化 | 小文字化だけで、NFKC などの正規化はしない | SPEC.md の記述どおり。全角英数の扱いは必要になってから足す |
| タグ推定の一致 | 英字は語全体での一致（部分一致ではない）、日本語は部分一致、複数一致は `prod` → `stg` → `dev` | D9 のとおり。04 のホスト名からの推定も同じ規則を前提にする |

## Risks / Trade-offs

- [issuer に `:` を含む、または issuer なしで account に `:` を含むエントリは、生成した URI を解析し直すと issuer と account の分かれ方が変わる] → 往復一致の保証範囲を spec に明記する。issuer は `issuer` パラメータでも渡るので、スマホの認証アプリでの表示への影響は限られる。必要になれば D5 の代替案（接頭辞一致）を足す
- [他のツールが issuer の空白を `+` で表した URI は正しく読めるが、`+` そのものを含む issuer を符号化せずに書いた URI は空白に化ける] → まれなケースとして受け入れ、生成側は常に `%20` を使う
- [フォルダ解除で `prod` タグを持つフォルダを消すと、配下のエントリの本番警告が消える] → spec に明記し、06 の UI で確認を出せるように `effectiveEnvTag` を提供する
- [タグ推定がキャメルケース（`myProd`）や数字付き（`prod2`）を拾わない] → 推定は提案にすぎず、ユーザーが手でタグを設定できる
- [ランダム操作列の生成が偏り、深い構造やエラー経路に十分届かない] → ID の選択を既存ノードに寄せ、存在しない ID も混ぜる。実行回数と列の長さを設定し、行カバレッジで到達を確かめる
- [ツリー操作が OTP パラメータを検査しないため、呼び出し側の誤りで不正なシークレットが保存されうる] → `totp` は不正なシークレットで reject するので表示時に検出できる。04・06 は otp-generation の正規化を通してから呼ぶ
- [`WeakMap` の鍵キャッシュはロック時に明示的に消せない] → 03 がキャッシュのオブジェクトごと参照を捨てる。`CryptoKey` は取り出し不可で作るので、残っていても鍵の生データは読めない
