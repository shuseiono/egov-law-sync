# e-Gov Law Sync

**結論:** このプラグインは [e-Gov法令検索（デジタル庁）](https://laws.e-gov.go.jp/) の法令API v2 から条文を取得し、Obsidian ノートを条ごとに自動生成・更新します。生成物は加工データであり、官報の正本ではありません。

## できること

- **Sync law（法令を同期）**: 法令名・略称・ビルトイン別名を入力して、現行施行版を条単位の Markdown に分割します。目次ノート（`法令名.md`）と台帳 `_laws.json` も更新します。
- **Search laws（法令を検索）**: API で候補を検索し、一覧モーダルで表示します。
- **Update all synced laws（同期済みを一括更新）**: 台帳の法令を順に再取得します。リビジョンが同じで別名も変わらなければスキップします。

## 設定

| 項目 | 既定 | 説明 |
|------|------|------|
| 出力フォルダ | `法文` | 法令フォルダと台帳の親 |
| 附則を含める | オフ | `法令名_附則.md` を生成 |
| 旧全文をゴミ箱へ | オン | 出力フォルダ**直下**の旧い `法令名.md` のみ `vault.trash`（条ファイルがあるサブフォルダ内は触りません） |

## データと権利表示

- **データソース:** e-Gov法令検索（デジタル庁）— 利用は [公共データ利用規約（第1.0版）PDL1.0](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0) に従います。
- **生成ファイル:** API 応答を条単位に分割・加工したもので、国・デジタル庁が作成した公式文書ではありません。**法令の正本は官報に基づきます。**
- 各ノート末尾に出典・免責の固定文言を入れます。
- 本プラグインはデジタル庁・政府とは無関係の第三者製です。

## 開発

    npm install
    npm run dev    # ウォッチビルド
    npm run build  # main.js 生成
    npm test       # スモークテスト

`manifest.json` / `styles.css` / `main.js` を Obsidian のプラグインフォルダへ配置してください。

## English summary

**e-Gov Law Sync** pulls Japanese statutes from the Digital Agency **e-Gov Law Search** API v2 and writes per-article Markdown plus an index and `_laws.json` ledger. Output is processed split data with attribution—not official text; **the authoritative source is the Official Gazette (官報)**. Use is under **PDL 1.0**. This plugin is not affiliated with the Digital Agency or the Government of Japan.
