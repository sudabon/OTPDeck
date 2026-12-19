# extension-settings Specification

## Purpose
ロック中も読む必要がある非機密の設定項目と既定値、保存場所を定める。設定が無い・壊れている場合でも、拡張が既定値で安全に動き続けるようにする。

## Requirements

### Requirement: 平文で保存する設定
拡張は、設定を `chrome.storage.local` のキー `settings` に暗号化せずに保存しなければならない（SHALL）。設定はロック中も読めなければならず（MUST）、設定にシークレットやボールトの中身（フォルダ名・エントリ名など）を含めてはならない（MUST NOT）。

#### Scenario: ロック中に設定を読む
- **WHEN** ロック中に自動ロックや画面ロックの判定のために設定を読む
- **THEN** マスターパスワードなしで設定の値が得られる

#### Scenario: 設定にボールトの中身が含まれない
- **WHEN** 既知のフォルダ名とシークレットを持つボールトを使った後に、キー `settings` の内容を取り出す
- **THEN** そのフォルダ名とシークレットは含まれない

### Requirement: 設定項目と既定値
拡張は、次の設定項目を持ち、保存された値が無い項目には既定値を使わなければならない（SHALL）。

- `autoLockMinutes`: 無操作で自動ロックするまでの分数。既定 15
- `lockOnScreenLock`: OS の画面ロックで即ロックするか。既定 true
- `clipboardClearSeconds`: コピー後にクリップボードを消去するまでの秒数。0 は無効。既定 0
- `showNextCodeWithinSeconds`: 残り秒数がこの値以下になったら次のコードを表示する。既定 5
- `levelLabels`: 深さごとの項目名。既定 `["サービス", "環境", "ロール"]`

#### Scenario: 初回インストール時の既定値
- **WHEN** 設定が一度も保存されていない状態で拡張を使う
- **THEN** autoLockMinutes 15、lockOnScreenLock true、clipboardClearSeconds 0、showNextCodeWithinSeconds 5、levelLabels `["サービス", "環境", "ロール"]` として動作する

### Requirement: 欠けた値・壊れた値への対処
拡張は、設定の項目が欠けている場合や型・範囲が不正な場合、その項目だけ既定値を使い、正しい項目は保存された値を使って動作しなければならない（SHALL）。設定の内容が壊れていることを理由に、ロック解除や自動ロックが止まってはならない（MUST NOT）。読み書き時の有効な範囲は、autoLockMinutes が1〜1440の整数、clipboardClearSeconds が0〜600の整数、showNextCodeWithinSeconds が0〜30の整数、levelLabels が空でない文字列3つの配列、lockOnScreenLock が真偽値とする。

#### Scenario: 一部の項目が不正
- **WHEN** 保存された設定の autoLockMinutes が文字列 `"abc"` で、lockOnScreenLock が false である
- **THEN** autoLockMinutes は既定の 15 として扱われ、lockOnScreenLock は false のまま扱われる

#### Scenario: 設定全体が壊れている
- **WHEN** キー `settings` にオブジェクトでない値が保存されている
- **THEN** すべての項目を既定値として動作し、ロック解除と自動ロックは通常どおり働く

### Requirement: 設定変更の反映
拡張は、設定が変更されたら、拡張を再起動しなくても次の判定や表示から新しい値を使わなければならない（SHALL）。

#### Scenario: 自動ロック時間を短くする
- **WHEN** ロック解除中に autoLockMinutes を 15 から 5 に変更し、5分間操作しない
- **THEN** 5分を過ぎた後の判定でロックされる
