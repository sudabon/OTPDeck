# Tasks

## 1. 検証スパイク（SPEC.md「要検証事項」の Phase 5）

- [x] 1.1 ショートカット由来の `activeTab` で、数秒後の `captureVisibleTab` が通るかを確かめる。使い捨てのブランチで、`start-qr-capture` の受信から 5 秒後と 20 秒後に `captureVisibleTab` を呼ぶ最小コードを `pnpm dev` で読み込み、通常のページで成否を記録する。検証: 両方の成否とエラー文を design.md の Risks に追記し、失敗した場合は `<all_urls>` を必須権限へ移す方針で spec の「サイドパネルのボタンで範囲選択を始める」「撮影失敗とアクセス権不足の案内」と design の D7・D8 を更新してから 2 以降に進む
- [x] 1.2 ツールバーアイコンでサイドパネルを開いた直後に、そのタブへ `activeTab` が付いているかを確かめる。任意のホスト権限を未許可のまま、アイコンで開いたサイドパネルから `executeScript` と `captureVisibleTab` を呼ぶ最小コードで成否を記録する。検証: 結果を design.md の Risks に追記し、付いている場合は D8 の順序（まず注入を試す）と spec の「サイドパネルのボタンで範囲選択を始める」を更新する
- [x] 1.3 `chrome.permissions.request({ origins: ['<all_urls>'] })` を許可済みの状態で呼んだとき、確認ダイアログなしに真で返るかを確かめる。検証: 結果を design.md の Risks に追記し、ダイアログが出る場合は D8 を代替案（許可状態の先読み）に切り替える

## 2. メッセージと撮影状態

- [x] 2.1 02 の `src/messaging/types.ts` に QR 系メッセージ（`START_QR_CAPTURE`、`CANCEL_QR_CAPTURE`、`QR_REGION_SELECTED`、`QR_CAPTURE_CANCELLED`、`QR_CAPTURED`、`QR_CAPTURE_FAILED`）があるかを確かめ、無いものを追加し、`START_QR_CAPTURE` / `QR_CAPTURED` / `QR_CAPTURE_FAILED` / `QR_CAPTURE_CANCELLED` に `windowId` を足す（design D6）。検証: `pnpm typecheck` が通り、受信側の `never` による網羅チェックで未処理の型があるとコンパイルエラーになることを一時的に case を消して確かめる
- [x] 2.2 `chrome.storage.session` の撮影状態 `qrCapture`（`state` / `reason` / `tabId` / `windowId` / `route` / `startedAt`）の読み書きと消去の関数を作る。検証: `chrome.storage.session` のフェイクを使った Vitest で、書き込んだ値に画像や dataURL のフィールドが無いこと、消去後に読むと空になることを確かめる

## 3. 範囲選択オーバーレイ（コンテンツスクリプト）

- [x] 3.1 `entrypoints/qr-overlay.content.ts` を `registration: 'runtime'` で作り、closed の Shadow DOM のホストを `document.documentElement` の最後の子に置く。ホストには `all: initial` と `position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair` を `!important` 付きで与え、ドラッグ前は全体を半透明に暗くし、画面下部に「ドラッグでQRコードを囲む / Escでキャンセル」を出す（design D3・D4）。検証: `pnpm build` の出力にオーバーレイのバンドルがあり、出力 manifest の `content_scripts` に含まれていないこと
- [x] 3.2 矩形の正規化（ドラッグの向きによらず左上と幅・高さにする）と 20×20 CSS px 未満の判定を純粋関数に切り出す。検証: Vitest で、逆向きのドラッグが同じ矩形になること、20×20 は確定、幅 19 または高さ 19 は無視、クリックだけ（0×0）は無視を確かめる
- [x] 3.3 `pointerdown` / `pointermove` / `pointerup` と `setPointerCapture` でドラッグを取り、矩形要素の `box-shadow: 0 0 0 100vmax rgba(0,0,0,.45)` で矩形の内側だけを明るく見せ、矩形の右側（収まらなければ左側）に「{幅} × {高さ}」を出す。`pointerdown` で `preventDefault` してページの文字選択とリンクを止める。小さすぎる選択では矩形だけ消して選び直させる。検証: 8.8 の E2E でドラッグ中に「180 × 160」が表示され、リンクが開かれず選択文字列が空であること
- [x] 3.4 Esc（`keydown` をキャプチャ段階で受ける）と右クリック（`contextmenu` を `preventDefault`）でオーバーレイを外して `QR_CAPTURE_CANCELLED` を送り、`CANCEL_QR_CAPTURE` を受けたらオーバーレイだけを外す。検証: 8.8 の E2E で Esc と右クリックの後にホスト要素が無く、サイドパネルの読み取り待ちの表示が消えること
- [x] 3.5 二重注入に備え、隔離ワールドのグローバルにオーバーレイの参照を持ち、既にあれば再利用する（design D4）。検証: 8.8 の E2E で開始を2回送った後もホスト要素が1つで、確定後の `QR_CAPTURED` が1回だけ届くこと
- [x] 3.6 確定時に矩形とビューポート（`window.innerWidth` / `innerHeight`）を確定し、ホストを DOM から外し、`requestAnimationFrame` を2回待ってから `QR_REGION_SELECTED` を送る（design D5）。検証: 8.8 の E2E で、白背景のフィクスチャの撮影画像の四隅と画面下部の画素がページ本来の白（255, 255, 255）であること

## 4. サービスワーカー: 起動経路・注入・撮影の中継

- [x] 4.1 `runtime.onInstalled` で右クリックメニューを `removeAll` → `create({ id: 'qr-capture', title: 'この画面のQRコードを読み取る', contexts: ['page', 'image'] })` で登録する。検証: `pnpm dev` で読み込み、ページの余白と画像の上の右クリックメニューに項目が出ることを手動で確かめる
- [x] 4.2 QR 取り込み用の登録関数を `background.ts` のトップレベルから同期的に呼び、`start-qr-capture` 専用の `commands.onCommand` リスナーと `contextMenus.onClicked` リスナーを登録する。どちらも最初の文で `sidePanel.open({ windowId })` を呼んでから撮影開始処理を始め、`windowId` が無ければ何もしない（design D2）。00 の `open-panel` 用リスナーには手を入れない。検証: `chrome` のフェイクを使った Vitest で、リスナーを呼んだ時点（最初の await より前）で `sidePanel.open` が呼ばれていること、`open-panel` を受けても本 change のリスナーは撮影開始処理も `sidePanel.open` も呼ばないこと（00 のリスナーとあわせて `sidePanel.open` が1回だけになること）を確かめる
- [x] 4.3 撮影開始処理を作る: 別タブの待ちがあれば `CANCEL_QR_CAPTURE` を送り、`qrCapture` を待ちにし、`executeScript` でオーバーレイを注入する。失敗したら、ボタン経路で `<all_urls>` が未許可なら `permission`、それ以外は `restricted` として `qrCapture` に書き、`QR_CAPTURE_FAILED` を送る（design D7・D13）。検証: `chrome` のフェイクを使った Vitest で、注入失敗 → `restricted`、ボタン経路かつ未許可 → `permission`、別タブの待ち → 先のタブへ `CANCEL_QR_CAPTURE` が送られることを確かめる
- [x] 4.4 `START_QR_CAPTURE { windowId }` を受けたら `tabs.query({ active: true, windowId })` で対象タブを決め、ボタン経路として撮影開始処理を呼ぶ。検証: 8.7 の E2E で、サイドパネルのタブから開始を送るとフィクスチャのページにオーバーレイが出ること
- [x] 4.5 `QR_REGION_SELECTED` を受けたら送信元タブが `qrCapture.tabId` と一致するかを確かめ、`captureVisibleTab(windowId, { format: 'png' })` で撮り、`QR_CAPTURED { imageDataUrl, rect, viewport, source: { origin: sender.origin, title }, windowId }` を送って `qrCapture` を消し、画像の参照を捨てる。撮影に失敗したら `capture_error` を送る。送信先が無ければ画像を捨てる（design D6）。検証: Vitest で、別タブからの選択は無視されること、撮影失敗で `capture_error` になること、`storage.session` への書き込みに画像が含まれないことを確かめる
- [x] 4.6 `CANCEL_QR_CAPTURE` を対象タブへ中継し、`QR_CAPTURE_CANCELLED` をサイドパネルへ中継する。`tabs.onRemoved` と `tabs.onUpdated` の `status: 'loading'` で対象タブの離脱を検知したら `qrCapture` を消して `QR_CAPTURE_CANCELLED` を送る（design D13）。検証: 8.8 の E2E で、読み取り待ちの間にフィクスチャのページを別 URL へ移動、またはタブを閉じると、サイドパネルの読み取り待ちの表示が消えること

## 5. サイドパネル: ボタン・読み取り待ち・案内

- [x] 5.1 サイドパネルの起動時に `windows.getCurrent()` で自分のウィンドウ ID を得て、QR 系メッセージを `windowId` が一致するものだけ処理するフィルタを作る。検証: Vitest で、別ウィンドウ宛ての `QR_CAPTURED` が無視されることを確かめ、手動で2つのウィンドウにサイドパネルを開いて片方で読み取り、もう片方に取り込みダイアログが開かないことを確かめる
- [x] 5.2 03 のヘッダーの「QRを読み取る」ボタンに、await を挟まずに `permissions.request({ origins: ['<all_urls>'] })` を呼ぶクリックハンドラを付け、許可されたら `START_QR_CAPTURE { windowId }` を送り、拒否されたら `commands.getAll()` の現在のキーで「ページへのアクセスが許可されませんでした。ショートカット（{キー}）で読み取れます」を出す（キーが無ければ「未設定」）（design D8）。検証: `chrome` のフェイクを使った Vitest で、拒否時の文言（既定キーと未設定の両方）を確かめ、手動で未許可の状態から許可・拒否の両方を試す
- [x] 5.3 サイドパネル上部（ロック画面を含む全画面）に「ページ上でQRコードを囲んでください」と「キャンセル」ボタンの読み取り待ち表示を作る。起動時に `qrCapture` を読み、以後はメッセージで更新し、「キャンセル」で `CANCEL_QR_CAPTURE` を送る。読み取り待ちに入った時点のドリルダウンの場所を記録する。検証: 8.8 の E2E で、開始後に表示が出ること、「キャンセル」でフィクスチャのページのホスト要素が消えること
- [x] 5.4 `QR_CAPTURE_FAILED` の reason ごとに案内を出す: `restricted` は「このページでは範囲選択できません。スクリーンショットを貼り付けてください」、`capture_error` は「画面を撮影できませんでした。もう一度お試しください」、`permission` は 5.2 と同じ案内。検証: Vitest で reason と文言の対応を確かめ、手動で `chrome://extensions` と Chrome ウェブストアのページでショートカットを押して案内が出ることを確かめる

## 6. 切り抜きとデコードの接続

- [x] 6.1 `src/qr/crop.ts` に純粋関数 `computeCropRect(rect, viewport, imageSize, margin = 8)` を作る（倍率 = 画像の幅 ÷ ビューポートの幅、開始は切り下げ・終了は切り上げ、画像の端で切り詰め）（design D9）。検証: `tests/unit/` の Vitest で、spec の5つのシナリオ（DPR 1、DPR 2、ズーム 150%、左上の切り詰め、右下の切り詰め）と端数のある倍率の表が通ること
- [x] 6.2 dataURL → Blob 変換を `atob` で自前実装する（design D10）。検証: Vitest でバイト列と MIME の往復を確かめ、`src/qr/` に `fetch(` が無いことを `grep` で確かめる
- [x] 6.3 `createImageBitmap` → `OffscreenCanvas` で切り抜いた `ImageData` を返す関数を作り、終わったら `ImageBitmap.close()` を呼ぶ。検証: 8.7 の E2E（CSP が入った E2E 用ビルド）で6種のフィクスチャが読めること
- [x] 6.4 `QR_CAPTURED` の受信処理を作る: 切り抜き → 04 のデコードと結果の扱い → TOTP なら読み取り元オリジンと 5.3 で記録した場所を付けて取り込みダイアログを開き、読み取り待ちの表示を終え、画像の参照を捨てる（design D11）。検証: デコードとダイアログを差し替えた Vitest で、オリジン `https://stg.example.com` と開始時の場所がダイアログに渡ること、QR が無い画像で 04 と同じ案内が出ることを確かめる

## 7. ロック中の保留

- [x] 7.1 ストアに `pendingCapture` を1件だけ持ち、ロック中に TOTP の結果が届いたら保持（新しい結果で上書き）し、読み取れなかった結果は保持せずに案内を出す（design D12）。検証: Vitest で、ロック中の TOTP → 保持、2回目 → 上書き、検出できない → 保持しない、ロック解除中 → 保持せずダイアログ、を確かめる
- [x] 7.2 02 のロック画面の上部に、`pendingCapture` があるときだけ「ロック解除すると登録を続けます」を出す。検証: 8.8 の E2E で、ロック中に白背景のフィクスチャを読み取ると案内が出て、取り込みダイアログは開かないこと
- [x] 7.3 ロック解除の成功後に `pendingCapture` で取り込みダイアログを開き、保持を消す。検証: 7.2 に続けてロック解除すると、既知の issuer と account で取り込みダイアログが開き、案内が消えること（E2E）
- [x] 7.4 保持が永続化されないことを確かめる。検証: E2E で、保持中に `chrome.storage.local` と `chrome.storage.session` を `JSON.stringify` してシークレットと otpauth URI が含まれないこと、サイドパネルのタブを再読み込みすると案内が消えていることを確かめる

## 8. Playwright の E2E 基盤と QR フィクスチャ

- [x] 8.1 devDependencies に `@playwright/test` と `qrcode`（必要なら型定義）を追加し、`pnpm test:e2e` スクリプトを用意する。検証: `pnpm install` 後にロックファイルが更新され、`pnpm exec playwright --version` が通ること
- [x] 8.2 `wxt.config.ts` で mode が `e2e` のときだけ `host_permissions: ['http://localhost/*']` を足し、E2E 用ビルドのスクリプト（`wxt build --mode e2e`）を足す。CSP の条件（00 の「`wxt build` かどうか」）は変えない（design D14）。検証: E2E 用ビルドの出力 manifest に `host_permissions: ["http://localhost/*"]` と CSP `connect-src 'none'` を含む 00 と同じ `extension_pages` があること、`pnpm build && pnpm test:manifest`（00）が通り本番ビルドの manifest に `host_permissions` が無いこと
- [x] 8.3 E2E 用ビルドで `http://localhost/*` だけのとき、`captureVisibleTab` が通るかを確かめる（design の Risks）。検証: 結果を design.md の Risks に追記し、拒否される場合は E2E 用ビルドに限り `<all_urls>` を `host_permissions` に加え、本番ビルドの manifest が変わっていないことを確かめる
- [x] 8.4 Playwright の起動ヘルパーを作る: `launchPersistentContext` に `--disable-extensions-except` と `--load-extension` で E2E 用ビルドを読み込み、拡張 ID をサービスワーカーの URL から取り、`sidepanel.html` を通常のタブで開き、テスト用のマスターパスワードでセットアップとロック解除を行う。デバイスピクセル比 1 と 2 のプロジェクトを作る。検証: スモークテストが両プロジェクトでサイドパネルのブラウズ画面まで進むこと
- [x] 8.5 デバイスピクセル比 2 のプロジェクトで、撮影画像の幅がビューポート幅の2倍になるかを確かめる（design の Risks）。検証: 結果を design.md の Risks に追記し、ならない場合は起動引数 `--force-device-scale-factor=2` に切り替えて2倍になることを確かめる
- [x] 8.6 `tests/fixtures/qr-pages/` に6種のページ（白背景 200 px、120 px、暗い背景で白黒反転、ページズーム 150% でスクロールした位置、クロスオリジン iframe 内、canvas 描画）と、ページのスタイルが強い検証用ページを作る。QR は既知のテスト用 otpauth URI（実在しないシークレット）から `qrcode` で描く。Playwright の `webServer` で `localhost` に配信し、iframe の中身は `127.0.0.1` から読み込む。検証: 各ページを開いたスクリーンショットで QR が想定の大きさと位置に描かれていること
- [x] 8.7 フィクスチャ6種の読み取り E2E を書く: サイドパネルのタブから `START_QR_CAPTURE` を送り、フィクスチャのページで QR の外接矩形を `page.mouse` でドラッグし、取り込みダイアログに既知の issuer と account が出ることを確かめる。ズームはサービスワーカー上で `chrome.tabs.setZoom(tabId, 1.5)` で設定し、マウス座標がずれる場合はズーム倍率で換算する。検証: `pnpm test:e2e` で 6 種 × デバイスピクセル比 1/2 の 12 件が通ること
- [x] 8.8 オーバーレイとロック中の保留の E2E を書く: ドラッグ中のサイズ表示、小さすぎる選択の無視、Esc と右クリックのキャンセル、二重起動でホストが1つ、サイドパネルの「キャンセル」、対象タブの移動・クローズで待ち表示が消える、撮影画像にオーバーレイが写らない（サイドパネルのタブで `QR_CAPTURED` を受けて画素を調べる）、スタイルの強いページでの表示と操作、リンクが開かず文字が選択されない、ロック中の保留とロック解除後のダイアログ。検証: `pnpm test:e2e` で全件が通ること
- [x] 8.9 通しの E2E「QRを囲んで登録し、コピーできる」を書く: 白背景のフィクスチャを囲み、取り込みダイアログで保存し、エントリ行をクリックして、クリップボード（`clipboard-read` を付与）の値が既知のシークレットから計算した現在のコード（周期の境目に備えて直前の周期も許容）と一致することを確かめる。検証: `pnpm test:e2e` で通ること
- [x] 8.10 平文漏えい確認の E2E を書く: 既知のシークレットと既知のフォルダ名で登録した後、サービスワーカー上で `chrome.storage.local.get(null)` を `JSON.stringify` し、シークレット・otpauth URI・フォルダ名・`data:image` が含まれないことを確かめる。検証: `pnpm test:e2e` で通ること

## 9. 最終確認

- [x] 9.1 `pnpm typecheck` / `pnpm test` / `pnpm build` が通ることを確かめ、あわせて `pnpm test:manifest`（00 のビルド成果物検査）と `pnpm test:e2e` が通ることを確かめる
- [x] 9.2 Phase 5 の受け入れ基準を満たすことを確かめる: QR フィクスチャ6種すべてで読み取れる（8.7）、`chrome://` ページでは案内が出る（`chrome://extensions` でショートカットを押す手動確認）、Esc でオーバーレイが消える（8.8）、キャプチャ画像にオーバーレイが写り込まない（8.8）
- [x] 9.3 手動で確かめる: Retina ディスプレイと外部モニタ（DPR 1）の両方で範囲選択ができる、テスト用アカウントで AWS の仮想 MFA デバイス登録画面と GitHub の 2FA 設定画面の QR を読み取り登録を完了できる、右クリックメニューとショートカットの変更後のキーで始められる、PDF ビューアでの挙動（読み取れるか案内が出るか）を design.md の Risks に記録する
