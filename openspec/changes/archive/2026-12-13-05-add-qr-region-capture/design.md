# Design

## Context

動機は proposal.md の Why を、要件は `specs/qr-region-capture/spec.md` を参照。ここでは実装方式と判断だけを書く。

- 実行コンテキストの分担は SPEC.md『全体アーキテクチャと技術スタック > 実行コンテキストの責務』に従う。復号済みデータとデコード結果はサイドパネルだけが扱い、サービスワーカーは起動・注入・撮影の中継、コンテンツスクリプト `qr-overlay` は範囲選択オーバーレイだけを担う
- 権限は SPEC.md『セキュリティ設計 > 権限』のとおり `activeTab` / `scripting` / `contextMenus` と任意の `<all_urls>` を使う。いずれも 00-scaffold-extension の manifest で宣言済みの前提で、本 change では権限を増やさない。`tabs` 権限は要求しない
- CSP は `connect-src 'none'`（SPEC.md『セキュリティ設計 > CSP』）。00 は CSP の付与を「`wxt build` によるビルドかどうか」で判定するので、配布用の本番ビルド（mode `production`）だけでなく E2E 用ビルド（mode `e2e`）にも同じ CSP が入る。キャプチャ画像の dataURL を `fetch` で Blob にできない
- 00 の manifest には `start-qr-capture` と `open-panel` の両コマンドが宣言済みで、サービスワーカーは `open-panel` のハンドラだけを持つ（`start-qr-capture` は無視する）。`start-qr-capture` の処理と右クリックメニューの登録は本 change が足す
- サービスワーカーはいつでも停止しうるので、状態はグローバル変数でなく `chrome.storage.session` に置き、リスナーはトップレベルで同期的に登録する（SPEC.md『ディレクトリ構成と manifest > background.ts の骨格』）
- 先行 change の成果を再利用する: QR のデコード順と結果の扱い・文言は 04 の `qr-image-decoding`、取り込みダイアログと初期値推定は 04 の `import-dialog`、ロック画面と `VAULT_LOCKED` は 02 の `vault-lock`、メッセージ型と送信元検証は 02 の `extension-messaging`、ヘッダーの「QRを読み取る」ボタンの置き場所は 03 の `vault-browsing`

## Goals / Non-Goals

**Goals:**

- ショートカット・右クリックメニュー・サイドパネルのボタンの3経路から、同じ範囲選択→撮影→切り抜き→デコード→取り込みダイアログの流れに合流させる
- デバイスピクセル比・ページズーム・スクロール・iframe・canvas の違いを、撮影画像からの倍率計算だけで吸収する
- ページ側とサービスワーカーの経路にデコード結果を一切流さない
- Playwright の E2E 基盤を立ち上げ、QR フィクスチャ6種 × デバイスピクセル比 1/2 と平文漏えい確認を自動化する

**Non-Goals:**

- QR デコードのアルゴリズム（BarcodeDetector → jsQR → 2倍拡大の再試行）、結果の文言、取り込みダイアログの初期値推定と重複チェック（04 の範囲。本 change は呼び出すだけ）
- ロック画面そのものとロック解除の処理（02 の範囲。本 change は案内文の表示を足すだけ）
- コマンド `open-panel`（Alt+Shift+O）の振る舞いとハンドラ（00 の `extension-shell` の範囲。本 change は 00 のリスナーに手を入れない）
- ピンチズーム（ビジュアルビューポートの拡大）中の範囲選択、1回の選択で複数の QR を取り込む操作、`otpauth-migration://`

## Decisions

### D1. ページを撮影して切り抜く方式を採る

出典: SPEC.md『QR範囲選択による取り込み』冒頭。

- 採用: オーバーレイで矩形を選ばせ、表示領域を撮影し、サイドパネルで切り抜いてデコードする
- 理由: 画面に見えていれば、クロスオリジンの画像・iframe・canvas 描画の QR でも同じ方法で読める。ページの DOM を読まないので、ページ側に渡す情報も最小になる
- 代替案: ページの DOM から `<img>` や `<canvas>` を探して画素を読む方式は、クロスオリジン画像で canvas が汚染される、iframe 内に届かない、ため不採用。`tabCapture` / `getDisplayMedia` は録画の許可確認が重く、静止画1枚には過剰なため不採用

### D2. 起動直後に await を挟まずサイドパネルを開く

出典: SPEC.md『QR範囲選択による取り込み > 処理手順』1、『background.ts の骨格』。

- 採用: QR 取り込み用の登録関数を `background.ts` のトップレベルから同期的に呼び、その中で `start-qr-capture` 専用の `chrome.commands.onCommand` リスナーと `chrome.contextMenus.onClicked` リスナーを登録する。どちらも最初の文として `chrome.sidePanel.open({ windowId: tab.windowId })` を呼び、その後でキャプチャ開始処理（非同期）を始める。`windowId` が得られなければ何もしない。右クリックメニューは `runtime.onInstalled` で `removeAll` → `create({ id: 'qr-capture', contexts: ['page', 'image'] })` と登録する
- 理由: await の後ではユーザー操作扱いが切れて `sidePanel.open` が失敗する。先にサイドパネルを開いておけば、結果と案内を常にサイドパネルで受け取れる。00 の `open-panel` 用リスナーは `start-qr-capture` を無視するので、別のリスナーを足せば 00 のコードを変えずに済み、コマンドごとに処理が1回だけ走る
- 代替案: 状態を読んでから開く（await 後に open）は失敗するため不採用。00 の `onCommand` リスナーに `start-qr-capture` の分岐を足す方式は、リスナーが1つにまとまる利点はあるが 00 の担当コードを書き換えることになるため不採用。ポップアップで結果を受ける方式はページをクリックした瞬間に閉じるため不採用

### D3. オーバーレイは実行時登録のコンテンツスクリプトとしてトップフレームにだけ注入する

出典: SPEC.md『処理手順』2、『ディレクトリ構成と manifest』の `qr-overlay.content.ts`（`registration: 'runtime'`）。

- 採用: WXT の `registration: 'runtime'` でビルドし、`chrome.scripting.executeScript({ target: { tabId }, files: [...] })` でトップフレームにだけ注入する（`allFrames` は使わない）
- 理由: 撮影は表示領域全体なので、トップフレームを覆えば iframe 内の QR も選べる。常駐させないので、普段のページ表示に影響しない
- 代替案: manifest の静的 `content_scripts` で全ページに常駐させる方式は、インストール時に広いホスト権限が要り、全ページで読み込まれるため不採用。`executeScript({ func })` でインライン関数を注入する方式は、型付きでバンドルしにくいため不採用

### D4. オーバーレイの構造とページからの隔離

出典: SPEC.md『処理手順』3。

- 採用: closed の Shadow DOM を持つホスト要素を `document.documentElement` の最後の子として置き、ホストに `all: initial` と `position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair` を `!important` 付きのインラインスタイルで与える。暗幕は、ドラッグ前はオーバーレイ全体の半透明背景、ドラッグ中は矩形要素の `box-shadow: 0 0 0 100vmax rgba(0,0,0,.45)` で作る。矩形は `pointerdown` / `pointermove` / `pointerup` と `setPointerCapture` で取り、座標は `clientX` / `clientY`（ビューポート基準の CSS px）で持つ。`pointerdown` で `preventDefault` してページ側の文字選択やリンクを止め、`keydown`（Esc）と `contextmenu` はキャプチャ段階で受けてキャンセルする（右クリックメニューは `preventDefault` で開かせない）
- 最前面の層: 実装では、closed の Shadow DOM の中に `<dialog>` を置いて `showModal()` で開き、最前面の層（top layer）に出す（レビューで判明: z-index だけでは、2FA の設定画面でよくあるページ側の `showModal()` のダイアログや全画面表示の要素より下になる。しかもモーダル表示中は外側のホストが inert になり、範囲選択できなかった）。後から開いたモーダルが最前面になるので、ページ側の要素は inert になって操作を受けない。Esc は dialog の `cancel` を `preventDefault` して中止として扱い、`::backdrop` は透明にして暗幕は自前で描く。`showModal()` が使えない場合は `show()` にして、z-index で最前面に置いたホストの中に出す。各入力ハンドラは `event.isTrusted` を確かめ、ページのスクリプトが作った偽のイベントでは確定も中止もしない
- 二重注入: 同じタブへの `executeScript` は同じ隔離ワールドで実行されるので、隔離ワールドのグローバルにオーバーレイの参照を持ち、既にあれば作り直さずに再利用する（ページのスクリプトからは見えない）
- 理由: closed の Shadow DOM と `all: initial` でページの CSS が内部に届かず、ページのスクリプトからも内部を触れない。`body` ではなく `documentElement` に付けるのは、`body` に `transform` があると `position: fixed` が崩れるため
- 代替案: ページの DOM に直接要素を置く方式は、ページの CSS（`* { cursor: ... !important }` など）に崩されるため不採用。iframe（拡張ページ）をオーバーレイにする方式は隔離は強いが、ページ側との座標の受け渡しが増えるため不採用

### D5. オーバーレイを外してから2フレーム待って撮影する

出典: SPEC.md『処理手順』4〜5。

- 採用: `pointerup` で矩形とビューポートの大きさ（`window.innerWidth` / `innerHeight`）を確定し、20×20 CSS px 未満（幅か高さのどちらかが 20 未満）なら矩形だけ消して選び直させる。確定したらホストを DOM から外し、`requestAnimationFrame` を2回待ってから `QR_REGION_SELECTED { rect, viewport }` を送る。サービスワーカーは `chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' })` で撮る
- 理由: 1回目の rAF で DOM の変更が描画に反映され、2回目で合成済みのフレームが確定するため、撮影画像にオーバーレイが写り込まない。PNG は非可逆圧縮のノイズがなく、小さい QR でもデコードしやすい
- 代替案: `opacity: 0` で隠す方式は合成のタイミングによって写り込みうるため不採用。`setTimeout` で一定時間待つ方式は環境依存で、遅すぎると操作感が落ちるため不採用。JPEG は容量は小さいが、細いモジュールがにじむため不採用

### D6. 撮影の状態は storage.session に、画像はメッセージだけで渡す

出典: SPEC.md『処理手順』5、『メッセージ定義』、『background.ts の骨格』末尾。

- 採用: サービスワーカーは開始時に `chrome.storage.session` の1キー（例 `qrCapture`）へ `{ state: 'waiting' | 'failed', reason?, tabId, windowId, route, startedAt }` を書く。撮影画像はこのキーにも他の storage にも置かず、`QR_CAPTURED { imageDataUrl, rect, viewport, source: { origin, title }, windowId }` のメッセージでだけサイドパネルへ渡し、送信後は参照を捨てる。`source.origin` には `sender.origin` を使う。`QR_REGION_SELECTED` の送信元タブが `qrCapture.tabId` と違えば無視する。サイドパネルは起動時に `qrCapture` を読み、起動前に起きた「待ち」や「失敗」も表示する
- ウィンドウの特定: `START_QR_CAPTURE`、`QR_CAPTURED`、`QR_CAPTURE_FAILED`、`QR_CAPTURE_CANCELLED` に `windowId` を持たせ、サイドパネルは `chrome.windows.getCurrent()` で得た自分のウィンドウ ID と一致するものだけを処理する。メッセージ型の定義は 02 の `extension-messaging`（`src/messaging/types.ts`）にあり、QR 系の型と `windowId` が無ければ本 change で追加する（SPEC.md の型からの拡張。仮定）
- 理由: ショートカット経路では、サイドパネルの読み込みより先に「制限ページ」の失敗が確定しうる。状態を storage.session にも置けば、遅れて起動したサイドパネルも取りこぼさない。画像は QR（つまりシークレット）を写しているので、メモリ上のメッセージ以外に残さない。`storage.session` は既定のアクセスレベルのままなのでコンテンツスクリプトからは読めない
- 代替案: サービスワーカーのグローバル変数で状態を持つ方式は、停止で失われるため不採用。画像も storage.session に置く方式は、QR 画像が残るため不採用。`windowId` を付けずにブロードキャストする方式は、複数ウィンドウのサイドパネルが同時に取り込みダイアログを開くため不採用。ウィンドウごとの `runtime.connect` ポートは確実だが、接続管理が増えるため不採用

### D7. 制限ページは注入の失敗で判定する

出典: SPEC.md『処理手順』2、『メッセージ定義』の `QR_CAPTURE_FAILED`。

- 採用: URL の一覧は持たず、`executeScript` が失敗したら原因を判定する。ボタン経路で `chrome.permissions.contains({ origins: ['<all_urls>'] })` が偽なら `reason: 'permission'`、それ以外は `reason: 'restricted'`。撮影（`captureVisibleTab`）の失敗は `reason: 'capture_error'`。サイドパネルは reason ごとに spec の文言を出す（`permission` はボタン経路で拒否されたときと同じ案内）
- 理由: `tabs` 権限なしでは注入前にタブの URL を確実に読めず、制限される URL も Chrome のバージョンで変わる。注入の可否そのものを判定に使えば一覧の保守が要らない
- 代替案: URL のパターン一覧（`chrome://`、ウェブストアのドメインなど）で事前判定する方式は、`tabs` 権限が要り、一覧が漏れるため不採用。エラーメッセージの文字列で原因を分ける方式は、Chrome の文言変更で壊れるため不採用

### D8. ボタン経路はクリックの中で直接許可を求める

出典: SPEC.md『起動経路』、『セキュリティ設計 > 権限』。

- 採用: 「QRを読み取る」のクリックハンドラで、await を挟まずに `chrome.permissions.request({ origins: ['<all_urls>'] })` を呼ぶ。許可済みなら確認なしに真で返るので、毎回呼んでよい。真なら `START_QR_CAPTURE { windowId }` を送り、サービスワーカーが `chrome.tabs.query({ active: true, windowId })` で対象タブを決めて注入する。偽なら `chrome.commands.getAll()` で `start-qr-capture` の現在のキーを取り、spec の案内文に埋める（空なら「未設定」）
- 理由: `permissions.request` はユーザー操作の中でしか呼べないので、先に `contains` を await すると操作扱いが切れるおそれがある。ショートカットのキーはユーザーが変えられるので、固定文言にしない
- 代替案: 許可状態をストアに先読みし、未許可のときだけ `request` する方式は、状態の同期（`permissions.onAdded` / `onRemoved`）が要るため次善とし、スパイクで「許可済みでも確認が出る」と分かった場合だけ採る

### D9. 倍率は撮影画像の幅 ÷ ビューポートの幅とし、純粋関数で計算する

出典: SPEC.md『処理手順』6、『テスト計画 > 単体テスト』の `crop`。

- 採用: `src/qr/crop.ts` を、DOM に依存しない純粋関数 `computeCropRect(rect, viewport, imageSize, margin = 8)` と、dataURL から `ImageData` を作る関数に分ける。倍率 `s = image.width / viewport.w` を縦横に使い、`x0 = floor((rect.x - 8) * s)`、`x1 = ceil((rect.x + rect.w + 8) * s)` を `[0, image.width]` に切り詰める（y も同様、上限は `image.height`）。ビューポートの幅にはスクロールバーを含む `window.innerWidth` を使う
- 理由: 撮影画像の実寸から倍率を出せば、デバイスピクセル比とページズームの両方を一度に吸収でき、どちらの値も別途取得しなくて済む。撮影画像にはスクロールバーも写るので、スクロールバーを含む幅で割るのが正しい。開始を切り下げ・終了を切り上げにすると、端数で QR の端を削らない。純粋関数にすると Vitest で DPR 1/2・ズーム150%・端の切り詰めを表で検証できる
- 代替案: ページの `devicePixelRatio` を送ってもらう方式は、ズームとの掛け合わせやスクロールバーの扱いで撮影画像の実寸とずれうるため不採用。縦横で別の倍率を使う方式は、高さ方向の端数で倍率がぶれるだけで得がないため不採用

### D10. dataURL → Blob は atob で自前変換する

出典: SPEC.md『セキュリティ設計 > CSP』、『処理手順』6。

- 採用: dataURL のヘッダーから MIME を取り、`atob` で復号したバイト列から `Blob` を作り、`createImageBitmap` → `OffscreenCanvas` の `getImageData` で切り抜く。デコード後は `ImageBitmap.close()` を呼び、dataURL・Blob・`ImageData` の参照を捨てる
- 理由: `connect-src 'none'` では `fetch(dataUrl)` が拒否される
- 代替案: `fetch(dataUrl)` は CSP で拒否されるため不採用。`<img src="data:...">` 経由の読み込みは `img-src data:` で動くが、DOM 要素と読み込み待ちが増えるだけなので不採用

### D11. デコードと取り込みダイアログは 04 の実装をそのまま呼ぶ

出典: SPEC.md『処理手順』6〜7、『手動入力・一括取り込み・QRエクスポート > 取り込みダイアログ』。

- 採用: 切り抜いた `ImageData` を 04 の `src/qr/decode.ts` に渡し、結果の分岐（TOTP / HOTP / 検出できない / TOTP 以外）と文言も 04 の処理を使う。TOTP なら、`source.origin` と「読み取り開始時にドリルダウンで開いていた場所」を付けて取り込みダイアログを開く。開いていた場所は、サイドパネルが読み取り待ちに入った時点の場所を記録しておく
- 理由: 3つの取り込み経路を同じダイアログに合流させる方針（SPEC.md『手動入力・一括取り込み・QRエクスポート』冒頭）に合わせ、文言と判定を一箇所に保つ
- 代替案: 範囲選択専用のデコード処理を持つ方式は、判定と文言が二重になるため不採用

### D12. ロック中の結果はサイドパネルのストアにだけ保持する

出典: SPEC.md『処理手順』7、『画面構成 > 画面一覧』のロック画面。

- 採用: Zustand のストアに `pendingCapture`（解析済みの TOTP、読み取り元オリジン、開始時の場所）を1件だけ持ち、新しい結果で上書きする。ロック画面（02）は `pendingCapture` があるとき上部に「ロック解除すると登録を続けます」を出す。ロック解除が成功したら取り込みダイアログを開いて `pendingCapture` を消す。サイドパネルを閉じればメモリごと消える。読み取れなかった結果は保持せず、そのまま案内を出す
- 理由: 復号済みデータとシークレットを扱うのはサイドパネルのメモリだけという原則（SPEC.md『全体アーキテクチャと技術スタック』）を守れる
- 代替案: `storage.session` に保持する方式は、サイドパネルの外（サービスワーカーから読める場所）にシークレットを置くため不採用。ロック中は読み取りを拒否して読み直させる方式は、SPEC.md の「ロック解除後にダイアログを出す」に反し、登録画面の QR が消えていると取り直せないため不採用

### D13. 二重起動と対象タブの離脱はサービスワーカーで後始末する

- 採用: 開始時に `qrCapture` が別タブの待ちを指していれば、そのタブへ `CANCEL_QR_CAPTURE` を送ってから新しいタブで始める。同じタブなら D4 の再利用でオーバーレイは1つのまま。対象タブの離脱は、サービスワーカーが `chrome.tabs.onRemoved`（閉じた）と `chrome.tabs.onUpdated` の `status: 'loading'`（別ページへの移動）で検知し、`qrCapture` を消して `QR_CAPTURE_CANCELLED` をサイドパネルへ送る。どちらも `tabs` 権限なしで使える
- 実装での補足（レビューで判明）:
  - タブの `status` は iframe の読み込みでも `loading` になる。そのため `status` だけで中止すると、広告やチャットの iframe があるページではドラッグ中に中止される。そこで注入結果の `documentId`（Chrome 106 以降）を `qrCapture` に保存しておく。`loading` と `complete` のときに `executeScript({ target: { tabId, documentIds } })` でその文書がまだあるかを確かめ、無くなっていたときだけ待ちを終える。移動の開始時（`loading`）は元の文書がまだ残っているので、読み込みの完了時（`complete`）に検知する。この確認はロックの外で行う
  - 待ちは注入に成功してから書く（範囲選択できないページで、一瞬でも待ちの表示を出さない）
  - 別のウィンドウの待ちを中止したときは、そのウィンドウのサイドパネルにも `QR_CAPTURE_CANCELLED` を送る。サイドパネルからの `CANCEL_QR_CAPTURE` には `windowId` を付け、サービスワーカーは同じウィンドウの読み取りだけを中止する
  - 確定を受けたとき、送信元のタブが表示中でなければ撮影せず `capture_error` にする（`captureVisibleTab` が撮るのはウィンドウで表示中のタブなので）
  - ロックを持ったままタブへのメッセージ送信を await しない（応答しないタブで、開始・確定・中止が止まらないようにする）
  - 失敗には時刻（`failedAt`）を持たせる。サイドパネルは起動時に 60 秒より古い失敗を表示せずに消す
- 理由: オーバーレイがページと一緒に消えても、サイドパネルの待ち表示だけが残るのを防ぐ
- 代替案: コンテンツスクリプトの `pagehide` で中止を送る方式は、アンロード中のメッセージ送信が確実でないため不採用

### D14. Playwright の E2E 基盤

出典: SPEC.md『テスト計画 > E2E(Playwright)』『QRフィクスチャ』。

- ビルド: `wxt build --mode e2e` を E2E 用ビルドとし、`wxt.config.ts` で mode が `e2e` のときだけ `host_permissions: ['http://localhost/*']` を足す。CSP は 00 の判定（`wxt build` かどうか）で E2E 用ビルドにも入るので、CSP の条件は変えず、本番と同じ CSP の下で atob 変換などを検証できることを出力 manifest で確かめる。00 の spec でいう「本番ビルド」は mode `production` に限るため、E2E 用ビルドの `host_permissions` は 00 の権限要件に反しない。本番ビルドの manifest が変わらないことは 00 の `pnpm test:manifest` で確かめる
- 起動: `chromium.launchPersistentContext(一時ディレクトリ, { args: ['--disable-extensions-except=<dir>', '--load-extension=<dir>'] })`。拡張 ID はサービスワーカーの URL（`chrome-extension://<id>/...`）から取る。デバイスピクセル比 1/2 は Playwright のプロジェクトを2つ作って切り替える
- 操作: `chrome-extension://<id>/sidepanel.html` を通常のタブで開き、テスト用のマスターパスワードでセットアップしてロック解除する。フィクスチャのページを同じウィンドウの前面に出し、サイドパネルのタブから `chrome.runtime.sendMessage({ type: 'START_QR_CAPTURE', windowId })` を送り、フィクスチャのページで `page.mouse` で QR の外接矩形をドラッグする
- フィクスチャ: `tests/fixtures/qr-pages/` に6種のページを置き、既知のテスト用 otpauth URI を `qrcode`（devDependency）で描く。テスト用のローカルサーバーを Playwright の `webServer` で `localhost` に立て、クロスオリジン iframe は `127.0.0.1` 側から読み込む。ページズーム 150% はサービスワーカー上で `chrome.tabs.setZoom(tabId, 1.5)` を呼んで設定する（仮定）
- 通しの E2E「QRを囲んで登録し、コピーできる」: 白背景のフィクスチャを囲み、取り込みダイアログで保存し、エントリ行をクリックしてクリップボード（`clipboard-read` を付与）の値が既知のシークレットから計算した現在のコード（周期の境目に備えて直前の周期も許容）と一致することを確かめる
- 平文漏えい確認: 既知のシークレットとフォルダ名で登録した後、サービスワーカー上で `chrome.storage.local.get(null)` を `JSON.stringify` し、シークレット・otpauth URI・フォルダ名が含まれないこと、`data:image` が含まれないことを確かめる
- 代替案: Puppeteer は拡張の読み込みはできるが、テストランナーとフィクスチャサーバーの統合を自前で持つことになるため不採用。サイドパネルを本物のサイドパネルとして操作する方法は Playwright にないため、通常タブで開く

## Risks / Trade-offs

- [要検証: ショートカット由来の `activeTab` が、数秒後（ドラッグ完了後）の `captureVisibleTab` まで有効か（SPEC.md『要検証事項』）] → tasks.md 冒頭のスパイクで確かめる。通らなければ `<all_urls>` を必須権限へ切り替え、ボタン経路の許可要求をなくす。その場合は spec の「サイドパネルのボタンで範囲選択を始める」と「撮影失敗とアクセス権不足の案内」を更新してから実装に入る
  - 結果（tasks 1.1、2026-12-13、Chrome for Testing 160.0.8195.19 / macOS、使い捨ての最小拡張で実キー入力）: ショートカットを押す前の `captureVisibleTab` は「Either the '<all_urls>' or 'activeTab' permission is required.」で失敗した。`start-qr-capture` を受けてから 0 秒・5 秒・20 秒後の `captureVisibleTab` はすべて成功した（エラーなし）。activeTab はページを移動するまで有効で、必須権限への切り替えは不要。spec と D7・D8 は変えない
  - 付記: キーを押し続けるとコマンドが複数回届く。そのたびに撮影すると「MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND」の制限にかかった。本実装は確定ごとに1回だけ撮影し、開始の重複はオーバーレイの再利用（D4）で吸収するので影響しない
- [要検証: ツールバーアイコンでサイドパネルを開いた直後に、そのタブへ `activeTab` が付いているか（SPEC.md『要検証事項』）] → 同じくスパイクで確かめる。付いていれば、ボタン経路でも許可を求める前にまず注入を試し、そのタブに限り任意権限なしで読めるようにする。この場合は D8 の順序と spec の「サイドパネルのボタンで範囲選択を始める」を更新する
  - 結果（tasks 1.2、同じ環境）: `openPanelOnActionClick: true` の拡張を拡張機能メニューからクリックしてサイドパネルを開き、開いた直後にアクティブなタブへ試した。`executeScript` は「Cannot access contents of the page. Extension manifest must request permission to access the respective host.」、`captureVisibleTab` は「Either the '<all_urls>' or 'activeTab' permission is required.」で失敗した。activeTab は付かないので、D8 の順序（まず許可を求める）と spec は変えない
- [E2E ビルドの `host_permissions: ['http://localhost/*']` だけでは、`captureVisibleTab`（`<all_urls>` か `activeTab` が必要）が拒否される可能性がある] → スパイクで確かめ、拒否されたら E2E ビルドに限り `<all_urls>` を `host_permissions` に加える。本番ビルドの権限は変えない
  - 結果（tasks 8.3、Playwright 1.66 / Chrome for Testing 160）: `http://localhost/*` だけでは `executeScript` は通るが、`captureVisibleTab` は「Either the '<all_urls>' or 'activeTab' permission is required.」で拒否された。E2E 用ビルドに限り `host_permissions` を `['http://localhost/*', '<all_urls>']` にした。本番ビルドの manifest に `host_permissions` が無いことは `pnpm test:manifest` で確かめた
- [Playwright の `deviceScaleFactor` のエミュレーションが `captureVisibleTab` の撮影画像の解像度に反映されない可能性がある] → スパイクで撮影画像の幅を確かめ、反映されなければ起動引数 `--force-device-scale-factor=2` でデバイスピクセル比 2 のプロジェクトを作る
  - 結果（tasks 8.5）: `deviceScaleFactor: 2` のエミュレーションでは、`devicePixelRatio` は 2 になるが撮影画像の幅は 1280（ビューポート幅と同じ）のままだった。起動引数 `--force-device-scale-factor=2` に切り替えると 2560（2倍）になった。E2E は独自オプション `dpr` を起動引数に渡し、ビューポートはウィンドウの大きさで決める（`viewport: null`）。あわせて、サービスワーカーで `fetch(dataURL)` が CSP（`connect-src 'none'`）で拒否されることも確かめた（D10 の前提どおり）
- [ページズーム 150% のとき、Playwright のマウス座標とページの CSS px がずれる可能性がある] → フィクスチャ4で、QR の外接矩形を `getBoundingClientRect` で取り、ずれる場合はズーム倍率で換算してからドラッグする
  - 結果（tasks 8.7）: `chrome.tabs.setZoom(tabId, 1.5)` の後も、Playwright の `boundingBox` とマウス座標はページの CSS px（`getBoundingClientRect` と同じ値）だった。換算は不要で、換算するとかえって選択範囲がずれた。`boundingBox` のままドラッグして、DPR 1/2 の両方で読み取れた
  - 別オリジンの iframe（別プロセスで描画）の上では、オーバーレイの DOM を置いた直後、描画が反映される前にドラッグすると入力が iframe 側へ届くことがあった。人の操作ではまず起きない間隔なので、E2E ではオーバーレイを置いてから2フレーム待って操作する
- [PDF ビューアは Chrome のバージョンによって注入できる場合がある] → 注入と撮影ができれば、そのまま読み取る（案内は出さない）。注入できなければ D7 のとおり案内を出す。手動確認で挙動を記録する
  - 結果（tasks 9.3、2026-12-13）: 普段使いの Chrome（macOS）の PDF ビューアでは、注入できずに「このページでは範囲選択できません。スクリーンショットを貼り付けてください」が出た（D7 のとおり）。一方、Chrome for Testing 160.0.8195.19 で http 配信の PDF を開いたタブには、注入できた（`executeScript` 成功）。PDF の配信元（`file://` か Web か）や Chrome のバージョンで挙動が分かれるが、どちらの場合も仕様の範囲で動く（注入できれば読み取り、できなければ案内）
- [撮影画像は QR、つまりシークレットを写しており、サービスワーカーは一時的にそれを扱う] → SPEC.md の設計どおり、サービスワーカーはデコードせず、storage にもログにも残さず、送信後に参照を捨てる。平文漏えい確認の E2E で `data:image` が storage に無いことも確かめる
- [ロック中の保留は、ロック中にもシークレットをサイドパネルのメモリに置く] → 保持は1件だけで、サイドパネルを閉じれば消える。永続化しないことを E2E で確かめる
- [`permissions.request` が許可済みでも確認を出す実装だった場合、毎回ダイアログが出る] → スパイクで確かめ、出る場合は D8 の代替案（許可状態の先読み）に切り替える
  - 結果（tasks 1.3、同じ環境）: 未許可で `permissions.request({ origins: ['<all_urls>'] })` を呼ぶとダイアログが出て、許可すると `true`（3.2 秒）、`permissions.contains` も `true` になった。許可済みで2回目に呼ぶと、ダイアログは出ずに 1 ms で `true` が返った。D8 のとおり毎回呼んでよい

## Assumptions

SPEC.md に書かれていない細部を次のとおり仮定する。

- サイズ表示は「{幅} × {高さ}」（CSS px の整数）とし、矩形の右側に置く。右側に収まらなければ左側に出す
- 20×20 CSS px 未満は「幅か高さのどちらかが 20 未満」と解釈する（20 ちょうどは確定）
- ボタン経路で許可を拒否されたときの案内は「ページへのアクセスが許可されませんでした。ショートカット（{キー}）で読み取れます」、キーが未割り当てなら {キー} を「未設定」とする。{キー} は `chrome.commands.getAll()` が返す表記をそのまま使う（macOS では「⌥⇧Q」、Windows・Linux では「Alt+Shift+Q」。`chrome://extensions/shortcuts` の表示と同じ）
- 撮影失敗の案内は「画面を撮影できませんでした。もう一度お試しください」とする
- 右クリックでのキャンセル時は、ページの右クリックメニューを開かせない
- 別のタブで範囲選択を始めたら、先のタブのオーバーレイを取り除く
- 読み取り待ちの表示（「ページ上でQRコードを囲んでください」と「キャンセル」）は、ロック画面を含むどの画面でもサイドパネル上部に出す
- 対象タブが閉じられたか別ページへ移動したら、読み取り待ちを終える
- ロック中の保留は1件だけで、新しい結果で上書きする。読み取れなかった場合は保留せずに案内を出す
- `QR_CAPTURED` の `source.title` は取れる場合だけ送り、v1 では使わない
- QR 系メッセージに `windowId` を持たせ、結果は範囲選択を始めたウィンドウのサイドパネルだけが処理する
- E2E のページズームはサービスワーカーから `chrome.tabs.setZoom` で設定する
