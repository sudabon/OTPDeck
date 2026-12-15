# otp-generation Specification

## Purpose
TOTP Tree がワンタイムパスワードを扱うための計算基盤として、Base32 シークレットの正規化・デコード・エンコード、RFC 6238 に準拠した TOTP コードの生成、otpauth URI の解析と生成の振る舞いとエラー種別を定める。

## Requirements

### Requirement: Base32 シークレットの正規化

システムは Base32 シークレットの入力を、英小文字を大文字に変換し、空白文字（スペース・タブ・改行）とハイフンを取り除き、末尾に連続する `=` を取り除いた形に正規化しなければならない（SHALL）。正規化後のシークレットは RFC 4648 のアルファベット（`A`〜`Z` と `2`〜`7`）だけからなり、パディングを含まない。

#### Scenario: 小文字・空白・ハイフンを含む入力

- **WHEN** `jbsw y3dp-ehpk 3pxp` を正規化する
- **THEN** 結果は `JBSWY3DPEHPK3PXP` になる

#### Scenario: 末尾のパディング

- **WHEN** `MZXW6===` を正規化する
- **THEN** 結果は `MZXW6` になり、デコードすると ASCII の `foo` になる

#### Scenario: 末尾以外の `=`

- **WHEN** `MZ=XW6` のように末尾以外に `=` を含む入力を正規化する
- **THEN** 不正文字を含む入力としてエラーになる

### Requirement: Base32 のデコード

システムは正規化したシークレットを RFC 4648 に従ってバイト列へデコードしなければならない（SHALL）。アルファベット外の文字を含む入力、末尾の端数ビットが 0 でない入力、RFC 4648 のエンコードでは生じない長さ（文字数を 8 で割った余りが 1・3・6）の入力は、エラーとして拒否しなければならない（MUST）。

#### Scenario: RFC 4648 第10節のテストベクタ

- **WHEN** 次の各入力を、パディングありの形となしの形の両方でデコードする
- **THEN** すべて右列の ASCII バイト列になる

| 入力（パディングあり） | 入力（パディングなし） | デコード結果 |
| --- | --- | --- |
| （空） | （空） | （空） |
| `MY======` | `MY` | `f` |
| `MZXQ====` | `MZXQ` | `fo` |
| `MZXW6===` | `MZXW6` | `foo` |
| `MZXW6YQ=` | `MZXW6YQ` | `foob` |
| `MZXW6YTB` | `MZXW6YTB` | `fooba` |
| `MZXW6YTBOI======` | `MZXW6YTBOI` | `foobar` |

#### Scenario: アルファベット外の文字

- **WHEN** `JBSW1!` のように `0`・`1`・`8`・`9` や記号を含む入力をデコードする
- **THEN** エラーになり、バイト列は返らない

#### Scenario: 端数ビットが 0 でない

- **WHEN** `MZ` をデコードする（1 バイト目の後に残る 2 ビットが `01`）
- **THEN** エラーになる

#### Scenario: 生じ得ない長さ

- **WHEN** `MZX` のように文字数を 8 で割った余りが 3 の入力をデコードする
- **THEN** エラーになる

### Requirement: Base32 のエンコード

システムはバイト列を RFC 4648 のアルファベットの大文字で、パディングを付けずに Base32 へエンコードしなければならない（SHALL）。

#### Scenario: パディングなしの出力

- **WHEN** ASCII の `f` と `foobar` をエンコードする
- **THEN** それぞれ `MY` と `MZXW6YTBOI` になり、`=` を含まない

#### Scenario: エンコードとデコードの往復

- **WHEN** 任意のバイト列をエンコードし、その結果をデコードする
- **THEN** 元のバイト列と一致する

### Requirement: RFC 6238 準拠の TOTP コード生成

システムは RFC 6238 に従って TOTP コードを生成しなければならない（SHALL）。カウンタ T は Unix 秒を周期で割った値の切り捨て（T0 = 0）とし、T を 8 バイトのビッグエンディアンにしたメッセージを、デコードしたシークレットを鍵とする HMAC（SHA1・SHA256・SHA512 のいずれか）で署名し、RFC 4226 の動的切り詰めで得た 31 ビット整数を 10 の桁数乗で割った余りを、桁数（6・7・8）まで先頭をゼロで埋めた文字列としなければならない（SHALL）。

#### Scenario: RFC 6238 Appendix B のテストベクタ

- **WHEN** 8 桁・周期 30 秒で、SHA1 は ASCII `12345678901234567890`（20 バイト）、SHA256 はそれを繰り返した 32 バイト、SHA512 は 64 バイトを鍵として、各 Unix 秒のコードを生成する（RFC 6238 正誤表 EID 2866 の鍵）
- **THEN** 次の表と全件一致する

| Unix 秒 | SHA1 | SHA256 | SHA512 |
| --- | --- | --- | --- |
| 59 | 94287082 | 46119246 | 90693936 |
| 1111111109 | 07081804 | 68084774 | 25091201 |
| 1111111111 | 14050471 | 67062674 | 99943326 |
| 1234567890 | 89005924 | 91819424 | 93441116 |
| 2000000000 | 69279037 | 90698825 | 38618901 |
| 20000000000 | 65353130 | 77737706 | 47863826 |

#### Scenario: 6 桁と 7 桁

- **WHEN** SHA1 の上記の鍵、周期 30 秒、Unix 秒 59 で、桁数 6 と 7 のコードを生成する
- **THEN** それぞれ `287082` と `4287082` になる

#### Scenario: 先頭のゼロ埋め

- **WHEN** SHA1 の上記の鍵、周期 30 秒、Unix 秒 1111111109 で、桁数 6 のコードを生成する
- **THEN** 先頭のゼロを残した `081804` になる

#### Scenario: 周期の違い

- **WHEN** シークレット `JBSWY3DPEHPK3PXP`、SHA1、6 桁で、周期 60 秒のときの Unix 秒 0 と 59 のコードを生成する
- **THEN** どちらもカウンタ 0 のコード `282760` になる

### Requirement: カウンタと残り秒数

システムは時刻（ミリ秒）と周期（秒）から、現在のカウンタ値と、次のカウンタに切り替わるまでの残り秒数を求めなければならない（SHALL）。残り秒数は「周期 −（経過した整数秒を周期で割った余り）」とし、1 以上かつ周期以下の整数でなければならない（SHALL）。カウンタは 32 ビットを超える値も欠けずに表せなければならない（MUST）。

#### Scenario: 周期境界の直前

- **WHEN** 周期 30 秒で、時刻が Unix 秒 29.999 のときのカウンタと残り秒数を求める
- **THEN** カウンタは 0、残り秒数は 1 になる

#### Scenario: 周期境界ちょうど

- **WHEN** 周期 30 秒で、時刻が Unix 秒 30 のときのカウンタと残り秒数を求める
- **THEN** カウンタは 1、残り秒数は 30 になる

#### Scenario: 境界をまたぐとコードが変わる

- **WHEN** シークレット `JBSWY3DPEHPK3PXP`、SHA1、6 桁、周期 30 秒で、Unix 秒 29 と 30 のコードを生成する
- **THEN** Unix 秒 29 は `282760`、Unix 秒 30 は `996554` になる

### Requirement: otpauth URI の解析

システムは `otpauth://totp/<ラベル>?<クエリ>` 形式の URI を解析し、issuer、account、シークレット、アルゴリズム、桁数、周期を取り出さなければならない（SHALL）。解析は次の規則に従わなければならない（SHALL）。

- 入力の前後の空白は無視し、スキーム `otpauth` と種別 `totp` の大文字小文字は区別しない
- ラベルはパーセントデコード前の最初の `:` で issuer と account に分け、それぞれをデコードして前後の空白を除く。空になった issuer と account は「なし」とする
- 生の `:` がない場合は、デコードして前後の空白を除いたラベル全体を account とする。ただし、空でないクエリの issuer に `:` を続けた文字列で始まる場合は、その接頭辞を除き、残りの前後の空白を除いたものを account とする。空なら「なし」とする
- クエリの `issuer` パラメータが空でなければ、ラベル側の issuer より優先する
- シークレットは「Base32 シークレットの正規化」の規則で正規化した値を返す
- 未知のパラメータ（`image` など）は無視する

#### Scenario: issuer と account を含むラベル

- **WHEN** `otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co` を解析する
- **THEN** issuer は `ACME Co`、account は `john@example.com`、アルゴリズムは SHA1、桁数は 6、周期は 30 になる

#### Scenario: issuer のないラベルと小文字のシークレット

- **WHEN** `otpauth://totp/john?secret=jbswy3dpehpk3pxp` を解析する
- **THEN** issuer はなし、account は `john`、シークレットは大文字に正規化された `JBSWY3DPEHPK3PXP` になる

#### Scenario: エンコードされたコロンを含むアカウント名

- **WHEN** `otpauth://totp/user%3Aadmin?secret=JBSWY3DPEHPK3PXP` を解析する
- **THEN** issuer はなし、account は `user:admin` になる

#### Scenario: エンコードされた区切りとクエリの issuer がある場合

- **WHEN** `otpauth://totp/ACME%3Ajohn?secret=JBSWY3DPEHPK3PXP&issuer=ACME` を解析する
- **THEN** issuer は `ACME`、account は `john` になる

#### Scenario: issuer パラメータの優先

- **WHEN** `otpauth://totp/Old:john?secret=JBSWY3DPEHPK3PXP&issuer=New` を解析する
- **THEN** issuer は `New`、account は `john` になる

#### Scenario: パラメータの指定

- **WHEN** `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=sha256&digits=8&period=60` を解析する
- **THEN** アルゴリズムは SHA256、桁数は 8、周期は 60 になる

#### Scenario: 未知のパラメータ

- **WHEN** `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&image=https%3A%2F%2Fexample.com%2Flogo.png` を解析する
- **THEN** `image` は無視され、解析は成功する

#### Scenario: スキームと種別の大文字小文字

- **WHEN** 前後に改行を含む `OTPAUTH://TOTP/x?secret=JBSWY3DPEHPK3PXP` を解析する
- **THEN** 解析は成功し、account は `x` になる

### Requirement: otpauth URI の検証とエラー種別

システムは otpauth URI のパラメータを検証し、省略されたパラメータには既定値（アルゴリズム SHA1、桁数 6、周期 30 秒）を使わなければならない（SHALL）。解析に失敗したときは、次のいずれかのエラー種別を返し、部分的な結果を返してはならない（MUST NOT）。

| エラー種別 | 条件 |
| --- | --- |
| `NOT_OTPAUTH` | `otpauth://totp/` または `otpauth://hotp/` の形式でない |
| `UNSUPPORTED_TYPE` | 種別が `hotp` |
| `MISSING_SECRET` | `secret` がない、または正規化後に空 |
| `INVALID_SECRET` | `secret` が Base32 として不正 |
| `INVALID_ALGORITHM` | `algorithm` が SHA1・SHA256・SHA512 以外（大文字小文字は区別しない） |
| `INVALID_DIGITS` | `digits` が 6・7・8 以外 |
| `INVALID_PERIOD` | `period` が 1 以上の 10 進整数でない |
| `INVALID_LABEL` | ラベルのパーセントエンコードが壊れている |

#### Scenario: シークレットがない

- **WHEN** `otpauth://totp/x?issuer=A` を解析する
- **THEN** `MISSING_SECRET` になる

#### Scenario: 不正なシークレット

- **WHEN** `otpauth://totp/x?secret=JBSW1!` を解析する
- **THEN** `INVALID_SECRET` になる

#### Scenario: 範囲外の桁数

- **WHEN** `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10` を解析する
- **THEN** `INVALID_DIGITS` になる

#### Scenario: 未対応のアルゴリズム

- **WHEN** `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5` を解析する
- **THEN** `INVALID_ALGORITHM` になる

#### Scenario: 不正な周期

- **WHEN** `period=0`、`period=-30`、`period=1.5`、`period=abc` のいずれかを含む URI を解析する
- **THEN** `INVALID_PERIOD` になる

#### Scenario: HOTP は未対応

- **WHEN** `otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0` を解析する
- **THEN** `UNSUPPORTED_TYPE` になる

#### Scenario: otpauth 以外の URI

- **WHEN** `https://example.com` を解析する
- **THEN** `NOT_OTPAUTH` になる

#### Scenario: 壊れたパーセントエンコード

- **WHEN** `otpauth://totp/%E0%A4?secret=JBSWY3DPEHPK3PXP` を解析する
- **THEN** `INVALID_LABEL` になる

### Requirement: otpauth URI の生成と往復一致

システムは OTP パラメータと issuer・account から `otpauth://totp/` の URI を生成しなければならない（SHALL）。生成する URI は次の形でなければならない（SHALL）。

- ラベルは、issuer があれば「パーセントエンコードした issuer」`:`「パーセントエンコードした account（なければ空）」、issuer がなければパーセントエンコードした account とする
- クエリには、正規化したシークレット（大文字、パディングなし）、`algorithm`、`digits`、`period` を必ず含め、issuer があれば `issuer` も含める。値の空白は `%20` で表す

生成した URI を解析した結果は、元のシークレット・アルゴリズム・桁数・周期・issuer・account と一致しなければならない（SHALL）。この往復一致は、issuer と account が前後に空白を持たない空でない文字列か「なし」であり、issuer が `:` を含まず、issuer がないときは account も `:` を含まない入力について保証する。

#### Scenario: issuer と account を持つエントリ

- **WHEN** シークレット `JBSWY3DPEHPK3PXP`、SHA1、6 桁、30 秒、issuer `ACME Co`、account `john@example.com` から URI を生成する
- **THEN** URI は `otpauth://totp/` で始まり、ラベルを解析すると issuer `ACME Co`・account `john@example.com` になり、クエリに `secret=JBSWY3DPEHPK3PXP`、`issuer=ACME%20Co`、`algorithm=SHA1`、`digits=6`、`period=30` を含む

#### Scenario: パディングを出さない

- **WHEN** 正規化後に `MZXW6` となるシークレットから URI を生成する
- **THEN** `secret=MZXW6` となり、URI に `=` のパディングを含まない

#### Scenario: 往復一致

- **WHEN** 上記の条件を満たす任意の OTP パラメータ・issuer・account から URI を生成し、それを解析する
- **THEN** 解析結果は生成に使った値と一致する
