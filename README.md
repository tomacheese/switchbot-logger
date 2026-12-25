# switchbot-logger

SwitchBot の温湿度計の温度・湿度を MariaDB に蓄積し、viewer でデバイス別に確認するツールです。複数の SwitchBot アカウントと複数のデバイスに対応しています。

## 構成

| コンテナ | 役割 |
| --- | --- |
| `logger` | SwitchBot API から温度・湿度を定期取得して DB に保存する |
| `viewer` | 蓄積したデータをデバイス別にグラフ表示する (`http://localhost:8080`) |
| `mariadb` | データの保存先 |

`logger` と `viewer` は、同じ `config.json` をマウントして読みます。

## データベースの認証情報

リポジトリ直下の `.env` に `MARIADB_ROOT_PASSWORD` と `MYSQL_PASSWORD` を設定してください。どちらも空でない、推測されにくい別々のパスワードを指定します。`.env` は Git の追跡対象外です。`config.json` の `db.password` には `MYSQL_PASSWORD` と同じ値を指定してください。

これらの環境変数は新規データベースの初期化時に適用されます。既存の `db-data` を使用する場合、環境変数を変更しても保存済みのパスワードは変更されません。既存の認証情報で接続し、MariaDB 側で root とアプリ用ユーザーのパスワードを変更してから、`.env` と `config.json` を合わせて更新してください。既存データを削除する必要はありません。

phpMyAdmin は提供していません。データベースの管理には `docker compose exec mariadb mariadb -u root -p` を使用してください。

## config.json

`config.json` はリポジトリ直下に置き、`docker-compose.yml` で `logger` と `viewer` にマウントされます。**アカウントやデバイスの追加は、このファイルを編集するだけで完結します。コードの変更、イメージの再ビルド、コンテナの再作成は不要です。**

### 配列形式 (推奨)

```json
{
  "accounts": [
    {
      "name": "home",
      "token": "<SwitchBot の token>",
      "secret": "<SwitchBot の secret>",
      "intervalSeconds": 60,
      "devices": ["<deviceId>"]
    },
    {
      "name": "green",
      "token": "<共有ホーム所有アカウントの token>",
      "secret": "<共有ホーム所有アカウントの secret>",
      "intervalSeconds": 60,
      "excludeDevices": ["<取得しない deviceId>"]
    }
  ],
  "legacyDeviceId": "<既存データの deviceId>",
  "db": {
    "host": "mariadb",
    "port": 3306,
    "username": "switchbot-logger",
    "password": "<DB パスワード>",
    "database": "switchbot-logger",
    "type": "mysql"
  }
}
```

| 項目 | 必須 | 説明 |
| --- | --- | --- |
| `accounts[].name` | はい | アカウントの表示名。ログに出力される。重複不可 |
| `accounts[].token` | はい | SwitchBot アプリで発行した token |
| `accounts[].secret` | いいえ | 指定すると API v1.1 (署名認証) で呼び出す。未指定なら v1.0 |
| `accounts[].intervalSeconds` | いいえ | 取得間隔 (秒)。既定は 60。API 上限を超える場合は自動的に引き上げられる (後述) |
| `accounts[].devices` | いいえ | 指定すると自動検出を行わず、この deviceId のみを取得する。自動検出の対象外のタイプも、ここで指定すれば取得を試みる |
| `accounts[].excludeDevices` | いいえ | 自動検出の結果から除外する deviceId |
| `legacyDeviceId` | いいえ | 複数デバイス対応前に蓄積された行 (`device_id` が空) に付与する deviceId |
| `db` | はい | DB の接続設定 |
| `discord` | いいえ | エラー通知と値の固着の警告の送信先。指定方法は「エラー通知 (Discord)」を参照 |

`devices` を指定しない場合は、アカウントのデバイス一覧 (`GET /devices`) から、温湿度を持つタイプ (Meter、Meter Plus、Meter Pro、防水温湿度計、Hub 2 など) を自動で取得対象にします。deviceId は `docker compose exec logger node dist/main.js --get-devices` (`logger` の起動中に実行する) で確認できます。

### エラー通知 (Discord)

デバイスの取得失敗や API 制限などのエラーと、値の固着の警告 (後述) を Discord に通知できます。`config.json` の最上位に `discord` を追加し、次のどちらか一方の形式で指定してください。

Webhook で送信する場合:

```json
{
  "discord": {
    "webhookUrl": "<Discord の Webhook URL>"
  }
}
```

Bot で送信する場合:

```json
{
  "discord": {
    "token": "<Bot の token>",
    "channelId": "<送信先チャンネルの ID>"
  }
}
```

- `webhookUrl` と、`token` と `channelId` の組は同時に指定できません。`token` と `channelId` は両方が必要で、空文字も指定できません。不正な場合は `config.json` 全体が不正として扱われます。
- `discord` を指定しない場合、エラー通知と警告は送信されず、スキップしたことを示す警告がログに出力されます。取得処理は通常どおり続きます。
- 送信に失敗した場合は、ログにエラーを出力するだけで再送しません。送信は 15 秒でタイムアウトします。
- Webhook URL と Bot の token は秘密情報です。ログには出力されません。

### 値の固着の警告

SwitchBot のクラウドは、ハブとの接続が切れても最後の値を成功応答として返し続けることがあり、API 応答には取得時刻がありません。そのため、同じデバイスの温度と湿度の組が 3 時間以上まったく変化しない場合は、値が固着しているとみなして Discord に警告 (`Warning (<アカウント名>)`) を送信します。

- 警告は、固着が続く間 1 回だけ送信されます。値が変化すると解除され、次に 3 時間以上固着した場合は再び送信されます。
- 固着が疑われる間も、取得した値は従来どおり DB に保存されます。
- 判定の状態は `logger` のメモリ上にあるため、再起動すると経過時間が数え直しになります。再起動前から固着していた場合、警告は再起動から最大 3 時間後になります。
- 警告の送信には `discord` の設定が必要です。未設定の場合は、ログに警告を出力するだけです。

### 従来の単一形式

従来の形式もそのまま使えます。

```json
{
  "token": "<SwitchBot の token>",
  "deviceId": "<deviceId>",
  "db": {
    "host": "mariadb",
    "port": 3306,
    "username": "switchbot-logger",
    "password": "<DB パスワード>",
    "database": "switchbot-logger",
    "type": "mysql"
  }
}
```

`accounts` が無い場合に、この形式として扱われます。名前が `default` のアカウント 1 つ、取得対象は `deviceId` のみ、`legacyDeviceId` は `deviceId` と同じ値になります。`accounts` がある場合は `accounts` が優先され、`token` と `deviceId` は無視されます。

### 設定の反映

`logger` は 10 秒ごとに `config.json` を読み直します。

- `accounts` (追加・削除・各項目の変更) と `discord` は、再起動なしで次の周期から反映されます。
- `db` と `legacyDeviceId` の変更は、`logger` の再起動 (`docker compose restart logger`) が必要です。`viewer` の `db` の変更も同様です。
- 保存途中などで JSON が壊れていた場合は、直前の正しい設定で動作を続け、エラーをログに出力します。起動時に不正な場合は、エラーを出力して終了します。

## 手順: アカウントやデバイスを追加する

1. `config.json` の `accounts` に、`name` と `token` (必要なら `secret`) を持つ要素を追加して保存する。
2. 数十秒以内にログに `[<name>] N devices, interval ...` が出力され、デバイスの蓄積が始まる。
3. viewer の画面右上のセレクトボックスで、追加したデバイスを選べる。

## API 上限と取得間隔

SwitchBot API はアカウントあたり 1 日 10,000 回が上限です。`logger` は 1 周期でデバイス 1 台につき 1 回の呼び出しを行うため、アカウントごとの実効間隔を次のように決めます。

```
実効間隔 (秒) = max(intervalSeconds, ceil(86400 × 対象台数 / (9000 − 24)))
```

9,000 はデバイス一覧の取得 (1 日 24 回) と再試行などの余裕を見込んだ予算です。たとえば 7 台のアカウントでは、`intervalSeconds` が 60 でも 68 秒に引き上げられます (1 日約 8,900 回)。引き上げられた場合は警告がログに出力されます。

## データベースの移行

起動時に `temparature` と `humidity` の両テーブルへ `device_id` と `device_name` の列が自動で追加されます。既存の行は、`legacyDeviceId` (従来形式では `deviceId`) の行として `device_id` が埋められます。

- `legacyDeviceId` を誤った deviceId にすると、既存の行が誤ったデバイスとして記録されます。必ず、従来から蓄積していたデバイスの ID を指定してください。
- `legacyDeviceId` が無く `device_id` が空の行がある場合は、警告がログに出力され、viewer には「不明」デバイスとして表示されます。

### ロールバック時の注意

旧バージョンの `logger` / `viewer` は、起動時にスキーマを同期するため、`device_id` / `device_name` の列と索引を削除します。温度・湿度の値の行は残りますが、新バージョンの稼働中に蓄積した、デバイスを区別する情報は失われます。旧バージョンに戻す場合は、事前にテーブルのダンプを取得してください。

```
docker compose exec mariadb mariadb-dump -uroot -p switchbot-logger temparature humidity > backup.sql
```

## 開発

`logger` と `viewer` はそれぞれ pnpm のプロジェクトです。

```
cd logger
pnpm install
pnpm test      # 単体テスト
pnpm lint      # prettier / eslint / tsc
```

`viewer` でも同じく `pnpm test` と `pnpm lint` を実行できます。
