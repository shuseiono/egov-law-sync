# e-Gov Law Sync

**e-Gov Law Sync** is an Obsidian plugin that fetches Japanese statutes from the [e-Gov Law Search](https://laws.e-gov.go.jp/) API v2, operated by the Digital Agency of Japan, and generates one Markdown note per article in your vault. It also writes an index note for each law and keeps a `_laws.json` ledger so synced laws can be updated in bulk when a new revision takes effect.

Each article note carries frontmatter (law name, law ID, revision ID, article number, heading, chapter hierarchy, enforcement date, source URL, and aliases), so articles link cleanly from your own notes, for example `[[民法_第709条]]` or via an abbreviation alias such as `[[民_第709条]]`. Law names resolve flexibly: official titles, common names, and built-in abbreviations (for example 憲法 for 日本国憲法， or 個人情報保護法 for 個人情報の保護に関する法律） all work, and when a partial match is ambiguous the plugin shows a candidate list instead of guessing. If e-Gov has not yet published the body of the currently enforced revision, the plugin falls back to the previous enforced revision, warns you in a notice and at the top of the index, and records the revision actually synced so a later bulk update picks up the new text.

## Commands

- **Sync law**: Enter a law name, common name, or abbreviation, plus optional space-separated aliases. The plugin resolves the law, splits the currently enforced revision into per-article Markdown notes under `<output folder>/<law name>/`, and updates the index note (`<law name>.md`) and the `_laws.json` ledger.
- **Search laws**: Search the e-Gov API by keyword and browse matching laws in a modal before syncing.
- **Update all synced laws**: Re-fetch every law in the ledger in order. Laws whose revision and aliases are unchanged are skipped.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Output folder | `法文` | Parent folder for law folders and the `_laws.json` ledger |
| Include supplementary provisions | Off | Also generate `<law name>_附則.md` |
| Trash old full-text file | On | Move a stale full-text `<law name>.md` directly under the output folder to the trash via `vault.trash`; files inside law subfolders are never touched |

## Data source and rights

- **Data source:** e-Gov Law Search (Digital Agency), API v2 — https://laws.e-gov.go.jp/. Use follows the [Public Data License v1.0 (PDL 1.0)](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0).
- **Processed data, not official text:** Generated notes split and reformat API responses per article. They are not documents created by the Government of Japan or the Digital Agency, and they must not be presented as such. **The authoritative text of each law is the Official Gazette （官報）.**
- Every generated note ends with a fixed attribution and disclaimer line naming the source.
- This plugin is a third-party tool and is not affiliated with the Digital Agency or the Government of Japan.

## Development

    npm install
    npm run dev    # watch build
    npm run build  # produce main.js
    npm test       # smoke test

For manual installation, copy `manifest.json`, `styles.css`, and `main.js` into your vault's `.obsidian/plugins/egov-law-sync/` folder and enable the plugin.

---

# 日本語

**e-Gov Law Sync** は、[e-Gov法令検索（デジタル庁）](https://laws.e-gov.go.jp/) の法令API v2 から日本の法令を取得し、条ごとに1つの Markdown ノートを vault 内に生成する Obsidian プラグインです。法令ごとの目次ノートと台帳 `_laws.json` も作成し、新しいリビジョンが施行されたときに同期済み法令を一括更新できます。

条文ノートには法令名・法令ID・リビジョンID・条番号・条見出し・編章節・施行日・出典URL・エイリアスを frontmatter に入れるため、`[[民法_第709条]]` や略称エイリアスの `[[民_第709条]]` のように自分のノートから直接リンクできます。法令名は正式名称・通称・ビルトイン略称（例：憲法→日本国憲法、個人情報保護法→個人情報の保護に関する法律）で解決し、部分一致で候補が複数あるときは勝手に選ばず候補一覧を表示します。現行施行版の本文が e-Gov に未公開のときは直前の施行版で同期し、通知と目次冒頭で警告して、実際に同期したリビジョンを台帳に記録します。本文が公開されれば一括更新で新しい版を取り込みます。

## コマンド

- **Sync law（法令を同期）**: 法令名・通称・略称と、任意でスペース区切りのエイリアスを入力します。現行施行版を条単位の Markdown に分割して `<出力フォルダ>/<法令名>/` に置き、目次ノート（`<法令名>.md`）と台帳 `_laws.json` を更新します。
- **Search laws（法令を検索）**: キーワードで e-Gov API を検索し、候補をモーダルで表示します。
- **Update all synced laws（同期済みを一括更新）**: 台帳の法令を順に再取得します。リビジョンとエイリアスが変わらなければスキップします。

## 設定

| 項目 | 既定 | 説明 |
|------|------|------|
| 出力フォルダ | `法文` | 法令フォルダと台帳 `_laws.json` の親フォルダ |
| 附則を含める | オフ | `<法令名>_附則.md` も生成します |
| 旧全文をゴミ箱へ | オン | 出力フォルダ直下の旧い `<法令名>.md` だけを `vault.trash` でゴミ箱へ移します。法令サブフォルダ内は触りません |

## データと権利表示

- **データソース:** e-Gov法令検索（デジタル庁）API v2 — https://laws.e-gov.go.jp/。利用は[公共データ利用規約（第1.0版）PDL1.0](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0)に従います。
- **加工データであり公式文書ではありません:** 生成ノートは API 応答を条単位に分割・整形したもので、国・デジタル庁が作成した文書ではなく、そのように表示してもいけません。**法令の正本は官報に基づきます。**
- 各ノート末尾に出典・免責の固定文言を入れます。
- 本プラグインはデジタル庁・政府とは無関係の第三者製です。

## 開発

    npm install
    npm run dev    # ウォッチビルド
    npm run build  # main.js 生成
    npm test       # スモークテスト

手動インストールでは `manifest.json` / `styles.css` / `main.js` を vault の `.obsidian/plugins/egov-law-sync/` へ配置してプラグインを有効化してください。
