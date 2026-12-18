/** Pure e-Gov law sync logic (no Obsidian imports). */

export const API_BASE = "https://laws.e-gov.go.jp/api/2";
export const GENERATOR_NOTE = "egov-law-sync（手編集禁止・再同期で上書き）";
export const USER_AGENT = "egov-law-sync/0.1.1 (+https://laws.e-gov.go.jp/)";

export const RIGHTS_SOURCE_LINE =
	"出典：e-Gov法令検索（デジタル庁）https://laws.e-gov.go.jp/";
export const RIGHTS_DISCLAIMER_LINE =
	"本ファイルはe-Gov法令検索のデータを条単位に分割・加工して生成したもので、国が作成したものではありません。法令の正本は官報に基づきます。";

export function rightsFooter(): string {
	return `\n\n---\n\n${RIGHTS_SOURCE_LINE}\n\n${RIGHTS_DISCLAIMER_LINE}\n`;
}

export class ApiError extends Error {
	status?: number;

	constructor(message: string, status?: number) {
		super(message);
		this.name = "ApiError";
		this.status = status;
	}
}

export class AmbiguousLawError extends Error {
	candidates: LawSummary[];

	constructor(candidates: LawSummary[]) {
		super("multiple laws match");
		this.name = "AmbiguousLawError";
		this.candidates = candidates;
	}
}

export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export interface JsonObject {
	[key: string]: JsonValue;
}

export type LawSummary = JsonObject;
export type RequestFn = (
	path: string,
	params?: Record<string, string>,
) => Promise<JsonValue>;

export async function apiGet(
	request: RequestFn,
	path: string,
	params?: Record<string, string>,
): Promise<JsonValue> {
	return request(path, params);
}

export function todayIso(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

export function nowIso(): string {
	const d = new Date();
	d.setMilliseconds(0);
	return d.toISOString();
}

const YAML_SPECIAL = /[:#\[\]{}|>&*!%@`",]/;

export function yamlScalar(value: string): string {
	if (YAML_SPECIAL.test(value) || value.trim() !== value) {
		return JSON.stringify(value);
	}
	return value;
}

export function yamlList(values: readonly string[]): string {
	const inner = values.map((v) => JSON.stringify(v)).join(", ");
	return `[${inner}]`;
}

export function numToArticleLabel(num: string): string {
	if (num.includes("_")) {
		const [base, branch] = num.split("_", 2);
		return `第${base}条の${branch}`;
	}
	if (num.includes(":")) {
		const [start, end] = num.split(":", 2);
		return `第${start}条〜第${end}条`;
	}
	return `第${num}条`;
}

export function numToBranchField(num: string): string {
	if (num.includes("_")) {
		const [base, branch] = num.split("_", 2);
		return `${base}の${branch}`;
	}
	if (num.includes(":")) {
		return num.replace(":", "〜");
	}
	return num;
}

export function articleFileStem(lawName: string, num: string): string {
	return `${lawName}_${numToArticleLabel(num)}`;
}

export function extractText(node: JsonValue): string {
	const parts: string[] = [];

	const walk = (n: JsonValue): void => {
		if (typeof n === "string") {
			parts.push(n);
		} else if (n && typeof n === "object" && !Array.isArray(n)) {
			const obj = n as JsonObject;
			if (obj.tag === "Rt") {
				return;
			}
			const children = obj.children;
			if (Array.isArray(children)) {
				for (const c of children) {
					walk(c);
				}
			}
		}
	};

	walk(node);
	return parts.join("");
}

export function titleText(node: JsonObject): string {
	const children = node.children;
	if (!Array.isArray(children)) {
		return "";
	}
	for (const c of children) {
		if (c && typeof c === "object" && !Array.isArray(c)) {
			const child = c as JsonObject;
			const t = String(child.tag ?? "");
			if (
				t === "PartTitle" ||
				t === "ChapterTitle" ||
				t === "SectionTitle" ||
				t === "ArticleTitle"
			) {
				return extractText(child).trim();
			}
		}
	}
	return "";
}

export function isDeletedArticle(article: JsonObject): boolean {
	const body = extractText(article);
	let title = "";
	const children = article.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				if (child.tag === "ArticleTitle") {
					title = extractText(child);
					break;
				}
			}
		}
	}
	const remainder = body.replace(title, "").trim();
	return remainder === "削除";
}

export function articleCaption(article: JsonObject): string | null {
	const children = article.children;
	if (!Array.isArray(children)) {
		return null;
	}
	for (const c of children) {
		if (c && typeof c === "object" && !Array.isArray(c)) {
			const child = c as JsonObject;
			if (child.tag === "ArticleCaption") {
				const s = extractText(child).trim();
				return s || null;
			}
		}
	}
	return null;
}

export function formatSentenceLines(node: JsonObject): string[] {
	const lines: string[] = [];

	const emitSentenceBlock = (sentRoot: JsonObject, prefix = ""): void => {
		const text = extractText(sentRoot).trim();
		if (text) {
			lines.push(prefix + text);
		}
	};

	const tag = node.tag;
	if (tag === "Sentence") {
		emitSentenceBlock(node);
		return lines;
	}
	if (tag === "ParagraphSentence" || tag === "ItemSentence") {
		const children = node.children;
		if (Array.isArray(children)) {
			for (const c of children) {
				if (c && typeof c === "object" && !Array.isArray(c)) {
					const child = c as JsonObject;
					if (child.tag === "Sentence") {
						emitSentenceBlock(child);
					}
				}
			}
		}
		return lines;
	}
	const children = node.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				lines.push(...formatSentenceLines(c as JsonObject));
			}
		}
	}
	return lines;
}

export function formatItemLine(item: JsonObject): string {
	let title = "";
	const children = item.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				if (child.tag === "ItemTitle") {
					title = extractText(child).trim();
					break;
				}
			}
		}
	}
	const restLines: string[] = [];
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				if (child.tag === "ItemSentence") {
					restLines.push(...formatSentenceLines(child));
				}
			}
		}
	}
	const rest = restLines.join(" ").trim();
	if (title && rest) {
		if (rest.startsWith(title)) {
			return rest;
		}
		return title + rest;
	}
	return title || rest;
}

export function formatSubitemLine(sub: JsonObject): string {
	let title = "";
	const children = sub.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				const t = String(child.tag ?? "");
				if (t === "Subitem1Title" || t === "Subitem2Title") {
					title = extractText(child).trim();
					break;
				}
			}
		}
	}
	const restLines: string[] = [];
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				const t = String(child.tag ?? "");
				if (t === "Subitem1Sentence" || t === "Subitem2Sentence") {
					restLines.push(...formatSentenceLines(child));
				}
			}
		}
	}
	const rest = restLines.join(" ").trim();
	if (title && rest) {
		if (rest.startsWith(title)) {
			return rest;
		}
		return title + rest;
	}
	return title || rest;
}

export function tableToMarkdown(table: JsonObject): string[] {
	const rows: string[][] = [];

	const collectRows = (node: JsonObject): void => {
		const tag = node.tag;
		if (tag === "TableRow") {
			const row: string[] = [];
			const children = node.children;
			if (Array.isArray(children)) {
				for (const c of children) {
					if (c && typeof c === "object" && !Array.isArray(c)) {
						const child = c as JsonObject;
						const ct = String(child.tag ?? "");
						if (ct === "TableColumn" || ct === "TableCell") {
							row.push(extractText(child).trim());
						}
					}
				}
			}
			if (row.length) {
				rows.push(row);
			}
		}
		const children = node.children;
		if (Array.isArray(children)) {
			for (const c of children) {
				if (c && typeof c === "object" && !Array.isArray(c)) {
					collectRows(c as JsonObject);
				}
			}
		}
	};

	collectRows(table);
	if (!rows.length) {
		return [];
	}
	const width = Math.max(...rows.map((r) => r.length));
	const norm = rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
	const lines: string[] = [];
	lines.push("| " + norm[0].join(" | ") + " |");
	lines.push("| " + norm[0].map(() => "---").join(" | ") + " |");
	for (let i = 1; i < norm.length; i++) {
		lines.push("| " + norm[i].join(" | ") + " |");
	}
	return lines;
}

export function formatArticleBody(article: JsonObject): string {
	const lines: string[] = [];
	const children = article.children;
	if (!Array.isArray(children)) {
		return "";
	}

	for (const childVal of children) {
		if (!childVal || typeof childVal !== "object" || Array.isArray(childVal)) {
			continue;
		}
		const child = childVal as JsonObject;
		const tag = child.tag;
		if (tag === "ArticleCaption" || tag === "ArticleTitle") {
			continue;
		}
		if (tag === "Paragraph") {
			let pnum = "";
			const pChildren = child.children;
			if (Array.isArray(pChildren)) {
				for (const c of pChildren) {
					if (c && typeof c === "object" && !Array.isArray(c)) {
						const pc = c as JsonObject;
						if (pc.tag === "ParagraphNum") {
							pnum = extractText(pc).trim();
						}
					}
				}
			}
			let bodyLines: string[] = [];
			if (Array.isArray(pChildren)) {
				for (const c of pChildren) {
					if (!c || typeof c !== "object" || Array.isArray(c)) {
						continue;
					}
					const pc = c as JsonObject;
					const pt = pc.tag;
					if (pt === "ParagraphNum") {
						continue;
					}
					if (pt === "ParagraphSentence") {
						bodyLines.push(...formatSentenceLines(pc));
					} else if (pt === "Item") {
						if (bodyLines.length) {
							lines.push(...bodyLines);
							bodyLines = [];
						}
						lines.push(formatItemLine(pc));
					} else if (pt === "Subitem1" || pt === "Subitem2") {
						if (bodyLines.length) {
							lines.push(...bodyLines);
							bodyLines = [];
						}
						lines.push(formatSubitemLine(pc));
					} else if (pt === "Table") {
						if (bodyLines.length) {
							lines.push(...bodyLines);
							bodyLines = [];
						}
						lines.push(...tableToMarkdown(pc));
					} else {
						bodyLines.push(...formatSentenceLines(pc));
					}
				}
			}
			if (bodyLines.length) {
				if (pnum) {
					const merged = bodyLines.length ? pnum + bodyLines[0] : pnum;
					lines.push(merged);
					lines.push(...bodyLines.slice(1));
				} else {
					lines.push(...bodyLines);
				}
			}
		} else if (tag === "Table") {
			lines.push(...tableToMarkdown(child));
		} else if (tag === "Item") {
			lines.push(formatItemLine(child));
		} else if (tag === "Subitem1" || tag === "Subitem2") {
			lines.push(formatSubitemLine(child));
		}
	}

	while (lines.length && !lines[lines.length - 1].trim()) {
		lines.pop();
	}
	return lines.join("\n\n");
}

export interface ArticleRecord {
	num: string;
	caption: string | null;
	headings: Record<string, string>;
	deleted: boolean;
	bodyMd: string;
}

export class IndexState {
	part: string | null = null;
	chapter: string | null = null;
	section: string | null = null;
	lines: string[] = [];

	headingPrefix(): [string | null, string | null, string | null] {
		return [this.part, this.chapter, this.section];
	}

	maybeEmitHeadings(headings: Record<string, string>): void {
		const part = headings["編"] ?? null;
		const chapter = headings["章"] ?? null;
		const section = headings["節"] ?? null;
		const cur = this.headingPrefix();
		const neu: [string | null, string | null, string | null] = [
			part,
			chapter,
			section,
		];
		if (
			cur[0] === neu[0] &&
			cur[1] === neu[1] &&
			cur[2] === neu[2]
		) {
			return;
		}
		if (part !== this.part) {
			if (part) {
				this.lines.push(`## ${part}`);
			}
			this.part = part;
			this.chapter = null;
			this.section = null;
		}
		if (chapter !== this.chapter) {
			if (chapter) {
				this.lines.push(`### ${chapter}`);
			}
			this.chapter = chapter;
			this.section = null;
		}
		if (section !== this.section) {
			if (section) {
				this.lines.push(`#### ${section}`);
			}
			this.section = section;
		}
	}
}

export function formatSupplementary(node: JsonObject): string {
	let label = "";
	const children = node.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			if (c && typeof c === "object" && !Array.isArray(c)) {
				const child = c as JsonObject;
				if (child.tag === "SupplProvisionLabel") {
					label = extractText(child).trim();
					break;
				}
			}
		}
	}
	const bodyLines = formatArticleBody(node);
	if (label) {
		return `## ${label}\n\n${bodyLines}`.trim();
	}
	return bodyLines;
}

export function walkLawBody(
	node: JsonValue,
	opts: {
		headings?: Record<string, string>;
		articles?: ArticleRecord[];
		indexState?: IndexState;
		includeSupplementary?: boolean;
		supplementaryParts?: string[];
		inMain?: boolean;
	} = {},
): void {
	const headings = { ...(opts.headings ?? {}) };
	const articles = opts.articles ?? [];
	const indexState = opts.indexState;
	const includeSupplementary = opts.includeSupplementary ?? false;
	const supplementaryParts = opts.supplementaryParts ?? [];
	let inMain = opts.inMain ?? false;

	if (!node || typeof node !== "object" || Array.isArray(node)) {
		return;
	}
	const obj = node as JsonObject;
	const tag = String(obj.tag ?? "");

	if (tag === "MainProvision") {
		const children = obj.children;
		if (Array.isArray(children)) {
			for (const c of children) {
				walkLawBody(c, {
					headings,
					articles,
					indexState,
					includeSupplementary,
					supplementaryParts,
					inMain: true,
				});
			}
		}
		return;
	}

	const h = { ...headings };
	if (tag === "Part") {
		const t =
			titleText(obj) ||
			extractText(obj).split("\n", 1)[0].slice(0, 80);
		h["編"] = t;
	} else if (tag === "Chapter") {
		h["章"] = titleText(obj) || "";
	} else if (tag === "Section") {
		h["節"] = titleText(obj) || "";
	} else if (tag === "SupplProvision") {
		if (includeSupplementary) {
			supplementaryParts.push(formatSupplementary(obj));
		}
		return;
	} else if (tag === "Article") {
		if (!inMain) {
			return;
		}
		const attr = obj.attr;
		const num =
			attr && typeof attr === "object" && !Array.isArray(attr)
				? String((attr as JsonObject).Num ?? "")
				: "";
		const cap = articleCaption(obj);
		const deleted = isDeletedArticle(obj);
		const body = deleted ? "" : formatArticleBody(obj);
		articles.push({
			num,
			caption: cap,
			headings: { ...h },
			deleted,
			bodyMd: body,
		});
		if (indexState) {
			indexState.maybeEmitHeadings(h);
			const label = numToArticleLabel(num);
			const capText = cap ?? "";
			const display = `${label}${capText}`;
			if (deleted) {
				indexState.lines.push(`- ${label} 削除`);
			} else {
				const stem = articleFileStem("{LAW}", num);
				indexState.lines.push(`- [[${stem}|${display}]]`);
			}
		}
		return;
	}

	const children = obj.children;
	if (Array.isArray(children)) {
		for (const c of children) {
			walkLawBody(c, {
				headings: h,
				articles,
				indexState,
				includeSupplementary,
				supplementaryParts,
				inMain,
			});
		}
	}
}

export function buildArticleFrontmatter(
	lawName: string,
	lawId: string,
	revisionId: string,
	enforcedDate: string,
	aliases: readonly string[],
	article: ArticleRecord,
): string {
	const lines = ["---"];
	lines.push("tags: [種別/条文]");
	if (aliases.length) {
		const aliasEntries = aliases.map(
			(a) => `${a}_${numToArticleLabel(article.num)}`,
		);
		lines.push(`aliases: ${yamlList(aliasEntries)}`);
	}
	lines.push(`法令名: ${yamlScalar(lawName)}`);
	lines.push(`法令ID: ${lawId}`);
	lines.push(`リビジョンID: ${revisionId}`);
	lines.push(`条番号: ${numToBranchField(article.num)}`);
	if (article.caption) {
		lines.push(`条見出し: ${yamlScalar(article.caption)}`);
	}
	for (const key of ["編", "章", "節"] as const) {
		if (article.headings[key]) {
			lines.push(`${key}: ${yamlScalar(article.headings[key])}`);
		}
	}
	lines.push(`施行日: ${enforcedDate}`);
	lines.push(`出典: https://laws.e-gov.go.jp/law/${lawId}`);
	lines.push(`生成: ${yamlScalar(GENERATOR_NOTE)}`);
	lines.push("---");
	return lines.join("\n");
}

export function buildArticleMarkdown(
	lawName: string,
	lawId: string,
	revisionId: string,
	enforcedDate: string,
	aliases: readonly string[],
	article: ArticleRecord,
): string {
	const cap = article.caption ?? "";
	const heading = `# ${lawName} ${numToArticleLabel(article.num)}${cap}`;
	const fm = buildArticleFrontmatter(
		lawName,
		lawId,
		revisionId,
		enforcedDate,
		aliases,
		article,
	);
	return `${fm}\n${heading}\n\n${article.bodyMd}${rightsFooter()}`;
}

export function buildIndexMarkdown(
	lawName: string,
	lawId: string,
	lawNum: string,
	revisionId: string,
	enforcedDate: string,
	aliases: readonly string[],
	articleCount: number,
	futureNotes: readonly string[],
	indexBodyLines: readonly string[],
	pendingCurrentRevisionNotes: readonly string[] = [],
): string {
	const lines = ["---"];
	lines.push("tags: [種別/法令]");
	if (aliases.length) {
		lines.push(`aliases: ${yamlList([...aliases])}`);
	}
	lines.push(`法令名: ${yamlScalar(lawName)}`);
	lines.push(`法令ID: ${lawId}`);
	lines.push(`法令番号: ${yamlScalar(lawNum)}`);
	lines.push(`現在リビジョンID: ${revisionId}`);
	lines.push(`施行日: ${enforcedDate}`);
	lines.push(`条数: ${articleCount}`);
	lines.push(`最終同期日: ${todayIso()}`);
	lines.push("---");
	if (pendingCurrentRevisionNotes.length) {
		lines.push("> **現行版の条文データ**");
		for (const note of pendingCurrentRevisionNotes) {
			lines.push(`> - ${note}`);
		}
		lines.push("");
	}
	if (futureNotes.length) {
		lines.push("> **施行予定の改正**");
		for (const note of futureNotes) {
			lines.push(`> - ${note}`);
		}
		lines.push("");
	}
	lines.push(...indexBodyLines);
	if (!indexBodyLines.length) {
		lines.push("");
	}
	return lines.join("\n") + rightsFooter();
}

export function parseIsoDate(s: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
	if (!m) {
		return null;
	}
	return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function futureRevisionNotes(
	revisions: readonly JsonObject[],
): string[] {
	const today = parseIsoDate(todayIso()) ?? new Date();
	const notes: string[] = [];
	const seen = new Set<string>();
	const enforcedIds = new Set<string>();
	for (const r of revisions) {
		if (r.current_revision_status === "CurrentEnforced") {
			const rid = String(r.law_revision_id ?? "");
			if (rid) {
				enforcedIds.add(rid);
			}
		}
	}
	for (const r of revisions) {
		const rid = String(r.law_revision_id ?? "");
		if (!rid || seen.has(rid) || enforcedIds.has(rid)) {
			continue;
		}
		const status = String(r.current_revision_status ?? "");
		let ed = String(
			r.amendment_scheduled_enforcement_date ??
				r.amendment_enforcement_date ??
				"",
		);
		if (!ed) {
			if (
				status === "FutureEnforced" ||
				status === "ScheduledEnforcement" ||
				status === "Unenforced" ||
				status === "UnenforcedRevision"
			) {
				ed = "(日付未定)";
			} else {
				continue;
			}
		}
		if (ed !== "(日付未定)") {
			const d = parseIsoDate(ed);
			if (d && d <= today) {
				continue;
			}
		}
		const title = String(
			r.amendment_law_title ?? r.law_title ?? "",
		);
		const key = `${ed}|${title}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		seen.add(rid);
		notes.push(`施行予定日 ${ed} — ${title}`);
	}
	return notes;
}

export interface LedgerEntry {
	law_id?: string;
	aliases?: string[];
	folder?: string;
	revision_id?: string;
	enforced_date?: string;
	article_count?: number;
	last_synced?: string;
	status?: string;
}

export type Ledger = Record<string, LedgerEntry>;

export function parseLedger(raw: string | null): Ledger {
	if (!raw) {
		return {};
	}
	try {
		const data = JSON.parse(raw) as unknown;
		if (data && typeof data === "object" && !Array.isArray(data)) {
			return data as Ledger;
		}
	} catch {
		/* ignore */
	}
	return {};
}

export function serializeLedger(ledger: Ledger): string {
	return JSON.stringify(ledger, null, 2) + "\n";
}

export function collectAliasRegistry(
	ledger: Ledger,
	skipLaw: string,
): { names: Set<string>; aliasMap: Map<string, string> } {
	const names = new Set(Object.keys(ledger).filter((k) => k !== skipLaw));
	const aliasMap = new Map<string, string>();
	for (const [name, entry] of Object.entries(ledger)) {
		if (name === skipLaw) {
			continue;
		}
		for (const a of entry.aliases ?? []) {
			aliasMap.set(a, name);
		}
	}
	return { names, aliasMap };
}

export function mergeAliases(
	lawName: string,
	ledger: Ledger,
	cliAliases: readonly string[],
): { aliases: string[]; warnings: string[] } {
	const warnings: string[] = [];
	const entry = ledger[lawName] ?? {};
	const current = [...(entry.aliases ?? [])];
	const { names, aliasMap } = collectAliasRegistry(ledger, lawName);
	const seen = new Set(current);
	for (const a of cliAliases) {
		if (seen.has(a)) {
			continue;
		}
		if (a === lawName || names.has(a)) {
			warnings.push(
				`alias '${a}' skipped: conflicts with another law name / 別名 '${a}' は他法令名と衝突のためスキップ`,
			);
			continue;
		}
		if (aliasMap.has(a)) {
			const owner = aliasMap.get(a)!;
			warnings.push(
				`alias '${a}' skipped: already used by '${owner}' / 別名 '${a}' は '${owner}' が使用中`,
			);
			continue;
		}
		current.push(a);
		seen.add(a);
	}
	return { aliases: current, warnings };
}

export const BUILTIN_ALIASES: Record<string, string> = {
	憲法: "日本国憲法",
	個人情報保護法: "個人情報の保護に関する法律",
	個情法: "個人情報の保護に関する法律",
	民訴法: "民事訴訟法",
	刑訴法: "刑事訴訟法",
	行訴法: "行政事件訴訟法",
	行手法: "行政手続法",
	行審法: "行政不服審査法",
	国賠法: "国家賠償法",
	地自法: "地方自治法",
	公選法: "公職選挙法",
	薬機法: "医薬品、医療機器等の品質、有効性及び安全性の確保等に関する法律",
	情プラ法: "特定電気通信による情報の流通によって発生する権利侵害等への対処に関する法律",
	プロバイダ責任制限法:
		"特定電気通信による情報の流通によって発生する権利侵害等への対処に関する法律",
	マイナンバー法:
		"行政手続における特定の個人を識別するための番号の利用等に関する法律",
};

export function revisionTitle(law: LawSummary): string {
	const ri = law.revision_info;
	if (ri && typeof ri === "object" && !Array.isArray(ri)) {
		return String((ri as JsonObject).law_title ?? "");
	}
	return "";
}

export function revisionStatus(law: LawSummary): string {
	const ri = law.revision_info;
	if (ri && typeof ri === "object" && !Array.isArray(ri)) {
		return String((ri as JsonObject).current_revision_status ?? "");
	}
	return "";
}

export function lawIdOf(law: LawSummary): string {
	const li = law.law_info;
	if (li && typeof li === "object" && !Array.isArray(li)) {
		return String((li as JsonObject).law_id ?? "");
	}
	return "";
}

export function enforcementDate(law: LawSummary): string {
	const ri = law.revision_info;
	if (ri && typeof ri === "object" && !Array.isArray(ri)) {
		const r = ri as JsonObject;
		return String(
			r.amendment_enforcement_date ??
				r.amendment_scheduled_enforcement_date ??
				"",
		);
	}
	return "";
}

export function lawNumOf(law: LawSummary): string {
	const li = law.law_info;
	if (li && typeof li === "object" && !Array.isArray(li)) {
		return String((li as JsonObject).law_num ?? "");
	}
	return "";
}

export function pickCurrentEnforced(laws: LawSummary[]): LawSummary {
	for (const law of laws) {
		if (revisionStatus(law) === "CurrentEnforced") {
			return law;
		}
	}
	return laws[0];
}

export function dedupeByLawIdPreferEnforced(
	laws: LawSummary[],
): LawSummary[] {
	const byId = new Map<string, LawSummary>();
	for (const law of laws) {
		const lid = lawIdOf(law);
		if (!lid) {
			continue;
		}
		const existing = byId.get(lid);
		if (!existing) {
			byId.set(lid, law);
			continue;
		}
		if (
			revisionStatus(law) === "CurrentEnforced" &&
			revisionStatus(existing) !== "CurrentEnforced"
		) {
			byId.set(lid, law);
		}
	}
	return [...byId.values()];
}

export function sortCandidates(candidates: LawSummary[]): LawSummary[] {
	return [...candidates].sort((a, b) => {
		const ta = revisionTitle(a);
		const tb = revisionTitle(b);
		if (ta !== tb) {
			return ta.localeCompare(tb, "ja");
		}
		return lawIdOf(a).localeCompare(lawIdOf(b));
	});
}

export function formatCandidateLine(index: number, law: LawSummary): string {
	const title = revisionTitle(law);
	const num = lawNumOf(law);
	const enf = enforcementDate(law);
	const status = revisionStatus(law);
	const lid = lawIdOf(law);
	return `${index}. ${title}  [${num}]  施行: ${enf || "—"}  ${status}  (${lid})`;
}

export function lawsFromListPayload(data: JsonValue): LawSummary[] {
	if (!data || typeof data !== "object" || Array.isArray(data)) {
		return [];
	}
	const laws = (data as JsonObject).laws;
	if (!Array.isArray(laws)) {
		return [];
	}
	return laws.filter(
		(x): x is LawSummary =>
			!!x && typeof x === "object" && !Array.isArray(x),
	);
}

export async function fetchLawsByTitleQuery(
	request: RequestFn,
	query: string,
): Promise<LawSummary[]> {
	const data = await apiGet(request, "/laws", { law_title: query });
	return lawsFromListPayload(data);
}

export async function resolveViaExactTitle(
	request: RequestFn,
	officialTitle: string,
): Promise<LawSummary | null> {
	const laws = await fetchLawsByTitleQuery(request, officialTitle);
	const exact = laws.filter((x) => revisionTitle(x) === officialTitle);
	if (!exact.length) {
		return null;
	}
	return pickCurrentEnforced(exact);
}

export function resolveLawFromPartial(
	userInput: string,
	laws: LawSummary[],
	pick: number | null | undefined,
): LawSummary {
	const deduped = dedupeByLawIdPreferEnforced(laws);
	if (!deduped.length) {
		throw new ApiError(`法令が見つかりません: '${userInput}' / Law not found`);
	}

	const titles = new Set(
		deduped.map((x) => revisionTitle(x)).filter((t) => t),
	);
	if (titles.size === 1) {
		const title = [...titles][0];
		const sameTitle = deduped.filter((x) => revisionTitle(x) === title);
		return pickCurrentEnforced(sameTitle);
	}

	const candidates = sortCandidates(deduped);
	if (pick == null) {
		throw new AmbiguousLawError(candidates);
	}
	if (pick < 1 || pick > candidates.length) {
		throw new ApiError(
			`--pick は 1〜${candidates.length} の範囲で指定してください（指定値: ${pick}）`,
		);
	}
	return candidates[pick - 1];
}

export async function resolveLawRecord(
	request: RequestFn,
	userInput: string,
	pick?: number | null,
): Promise<{ lawId: string; law: LawSummary; officialTitle: string }> {
	let laws = await fetchLawsByTitleQuery(request, userInput);
	const exact = laws.filter((x) => revisionTitle(x) === userInput);
	if (exact.length) {
		const law = pickCurrentEnforced(exact);
		return {
			lawId: lawIdOf(law),
			law,
			officialTitle: revisionTitle(law),
		};
	}

	if (userInput in BUILTIN_ALIASES) {
		const official = BUILTIN_ALIASES[userInput];
		const resolved = await resolveViaExactTitle(request, official);
		if (resolved) {
			return {
				lawId: lawIdOf(resolved),
				law: resolved,
				officialTitle: revisionTitle(resolved),
			};
		}
		laws = await fetchLawsByTitleQuery(request, official);
		const exactOff = laws.filter((x) => revisionTitle(x) === official);
		if (exactOff.length) {
			const law = pickCurrentEnforced(exactOff);
			return {
				lawId: lawIdOf(law),
				law,
				officialTitle: revisionTitle(law),
			};
		}
		throw new ApiError(
			`別名からの法令解決に失敗しました: '${userInput}' -> '${official}'`,
		);
	}

	const law = resolveLawFromPartial(userInput, laws, pick ?? null);
	return {
		lawId: lawIdOf(law),
		law,
		officialTitle: revisionTitle(law),
	};
}

export async function searchLaws(
	request: RequestFn,
	query: string,
): Promise<LawSummary[]> {
	const laws = await fetchLawsByTitleQuery(request, query);
	const deduped = dedupeByLawIdPreferEnforced(laws);
	return sortCandidates(deduped);
}

export function resolveLedgerKey(
	ledger: Ledger,
	userInput: string,
	lawId: string,
	officialTitle: string,
): string {
	const ent = ledger[userInput];
	if (ent?.law_id === lawId) {
		return userInput;
	}
	if (userInput === officialTitle) {
		return officialTitle;
	}
	if (officialTitle in ledger) {
		return officialTitle;
	}
	return officialTitle;
}

export interface GeneratedFile {
	relativePath: string;
	content: string;
}

export interface SyncPlan {
	lawName: string;
	userInput: string;
	lawId: string;
	revisionId: string;
	officialTitle: string;
	ledgerKey: string;
	folder: string;
	aliases: string[];
	warnings: string[];
	skippedUnchanged: boolean;
	files: GeneratedFile[];
	ledgerEntry: LedgerEntry;
	ledgerKeyToWrite: string;
	fullLedger: Ledger;
	trashRelativePaths: string[];
	indexRelativePath: string;
	stats: {
		articlesWritten: number;
		articlesUnchanged: number;
		skippedDeleted: number;
		indexStatus: "written" | "unchanged";
	};
}

export interface SyncPlanInput {
	outputFolder: string;
	lawNameInput: string;
	cliAliases: string[];
	includeSupplementary: boolean;
	force: boolean;
	pick?: number | null;
	ledger: Ledger;
	readFile: (relativePath: string) => Promise<string | null>;
}

function asObject(v: JsonValue): JsonObject | null {
	if (v && typeof v === "object" && !Array.isArray(v)) {
		return v as JsonObject;
	}
	return null;
}

function revisionsArrayFromPayload(
	revisionsPayload: JsonObject | null,
): JsonObject[] {
	const revList = revisionsPayload?.revisions;
	if (!Array.isArray(revList)) {
		return [];
	}
	return revList.filter(
		(x): x is JsonObject =>
			!!x && typeof x === "object" && !Array.isArray(x),
	);
}

function findCurrentEnforcedRevision(
	revisions: readonly JsonObject[],
): JsonObject | undefined {
	return revisions.find(
		(r) => String(r.current_revision_status ?? "") === "CurrentEnforced",
	);
}

function findLatestPreviousEnforced(
	revisions: readonly JsonObject[],
): JsonObject | undefined {
	const prev = revisions.filter(
		(r) => String(r.current_revision_status ?? "") === "PreviousEnforced",
	);
	if (!prev.length) {
		return undefined;
	}
	return [...prev].sort((a, b) => {
		const da = String(a.amendment_enforcement_date ?? "");
		const db = String(b.amendment_enforcement_date ?? "");
		return db.localeCompare(da);
	})[0];
}

function isoDayBefore(isoDate: string): string | null {
	const d = parseIsoDate(isoDate);
	if (!d) {
		return null;
	}
	d.setDate(d.getDate() - 1);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/** PreviousEnforced fallback when GET /law_data/{lawId} returns HTTP 404. */
async function fetchLawDataWithPreviousFallback(
	request: RequestFn,
	lawId: string,
	revisions: readonly JsonObject[],
): Promise<{
	lawData: JsonObject;
	warning: string;
	pendingCurrentRevisionNotes: string[];
}> {
	try {
		const data = asObject(await apiGet(request, `/law_data/${lawId}`));
		if (!data) {
			throw new ApiError("law_data response invalid");
		}
		return {
			lawData: data,
			warning: "",
			pendingCurrentRevisionNotes: [],
		};
	} catch (e) {
		if (!(e instanceof ApiError) || e.status !== 404) {
			throw e;
		}
	}

	const current = findCurrentEnforcedRevision(revisions);
	const previous = findLatestPreviousEnforced(revisions);
	if (!previous) {
		throw new ApiError(
			"法令データが取得できません（HTTP 404）。e-Govに現行施行版の条文データが未公開で、代替となる以前の施行版も見つかりませんでした / Law data not found (HTTP 404). The current revision body is not available on e-Gov and no PreviousEnforced revision exists.",
			404,
		);
	}

	const previousRevisionId = String(previous.law_revision_id ?? "");
	if (!previousRevisionId) {
		throw new ApiError(
			`法令データが取得できません（HTTP 404）/ Law data not found (HTTP 404) for ${lawId}`,
			404,
		);
	}

	const currentEnfDate = String(current?.amendment_enforcement_date ?? "");
	const previousEnfDate = String(previous.amendment_enforcement_date ?? "");

	let lawData: JsonObject | null = null;
	try {
		lawData = asObject(
			await apiGet(request, `/law_data/${previousRevisionId}`),
		);
	} catch (e2) {
		if (e2 instanceof ApiError && e2.status === 404 && currentEnfDate) {
			const asof = isoDayBefore(currentEnfDate);
			if (asof) {
				lawData = asObject(
					await apiGet(request, `/law_data/${lawId}`, { asof }),
				);
			} else {
				throw e2;
			}
		} else {
			throw e2;
		}
	}

	if (!lawData) {
		throw new ApiError(
			`法令データが取得できません（HTTP 404）/ Law data not found (HTTP 404) for ${lawId}`,
			404,
		);
	}

	const currentDateLabel = currentEnfDate || "（日付不明）";
	const previousDateLabel = previousEnfDate || "（日付不明）";
	const warning =
		`e-Govに施行日 ${currentDateLabel} の現行施行版の条文データがまだ公開されていません。代替として施行日 ${previousDateLabel} の以前の施行版を同期しました。公開後に「Update all synced laws」で現行版を取り込んでください。 / ` +
		`The current enforced revision body (enforced ${currentDateLabel}) is not yet available on e-Gov; synced the previous enforced revision (enforced ${previousDateLabel}) instead. Run "Update all synced laws" once the new revision is published.`;
	const pendingCurrentRevisionNotes = [
		`施行日 ${currentDateLabel} の現行施行版はe-Govに条文データが未公開です。本インデックスは施行日 ${previousDateLabel} の版を反映しています。`,
	];

	return { lawData, warning, pendingCurrentRevisionNotes };
}

export function iterOldFulltextRelativePaths(
	outputFolder: string,
	officialTitle: string,
	userInput: string,
): string[] {
	const titles = [officialTitle];
	if (userInput !== officialTitle) {
		titles.push(userInput);
	}
	const paths: string[] = [];
	const seen = new Set<string>();
	for (const title of titles) {
		const rel = `${outputFolder}/${title}.md`;
		if (!seen.has(rel)) {
			seen.add(rel);
			paths.push(rel);
		}
	}
	return paths;
}

export async function buildSyncPlan(
	request: RequestFn,
	input: SyncPlanInput,
): Promise<SyncPlan> {
	const userInput = input.lawNameInput;
	let lawId: string;
	let officialTitle: string;

	const existing = input.ledger[userInput];
	if (existing?.law_id && input.pick == null) {
		lawId = existing.law_id;
		officialTitle = userInput;
	} else {
		const resolved = await resolveLawRecord(
			request,
			userInput,
			input.pick,
		);
		lawId = resolved.lawId;
		officialTitle = resolved.officialTitle;
	}

	const ledgerKey = resolveLedgerKey(
		input.ledger,
		userInput,
		lawId,
		officialTitle,
	);
	const entry: LedgerEntry = { ...(input.ledger[ledgerKey] ?? {}) };
	entry.law_id = lawId;
	const folder = entry.folder ?? ledgerKey;
	entry.folder = folder;

	const extraAliases = [...input.cliAliases];
	if (userInput !== ledgerKey && !extraAliases.includes(userInput)) {
		extraAliases.push(userInput);
	}
	const lawName = ledgerKey;

	const warnings: string[] = [];
	const { aliases, warnings: aliasWarnings } = mergeAliases(
		lawName,
		input.ledger,
		extraAliases,
	);
	warnings.push(...aliasWarnings);
	const aliasesChanged =
		JSON.stringify([...(entry.aliases ?? [])].sort()) !==
		JSON.stringify([...aliases].sort());
	entry.aliases = aliases;

	const revisionsPayload = asObject(
		await apiGet(request, `/law_revisions/${lawId}`),
	);
	const revisions = revisionsArrayFromPayload(revisionsPayload);
	const { lawData, warning: lawDataFallbackWarning, pendingCurrentRevisionNotes } =
		await fetchLawDataWithPreviousFallback(request, lawId, revisions);
	if (lawDataFallbackWarning) {
		warnings.push(lawDataFallbackWarning);
	}

	const lawInfo = asObject(lawData.law_info) ?? {};
	const revisionInfo = asObject(lawData.revision_info) ?? {};
	const revisionId = String(revisionInfo.law_revision_id ?? "");
	const enforcedDate = String(
		revisionInfo.amendment_enforcement_date ?? "",
	);
	const lawNum = String(lawInfo.law_num ?? "");

	const outDir = `${input.outputFolder}/${folder}`;
	const indexRelativePath = `${outDir}/${lawName}.md`;

	if (
		!input.force &&
		!aliasesChanged &&
		entry.revision_id === revisionId &&
		entry.status === "synced"
	) {
		const trashPaths = iterOldFulltextRelativePaths(
			input.outputFolder,
			lawName,
			userInput,
		).filter((p) => p !== indexRelativePath);

		return {
			lawName,
			userInput,
			lawId,
			revisionId,
			officialTitle,
			ledgerKey,
			folder,
			aliases,
			warnings,
			skippedUnchanged: true,
			files: [],
			ledgerEntry: entry,
			ledgerKeyToWrite: lawName,
			fullLedger: input.ledger,
			trashRelativePaths: trashPaths,
			indexRelativePath,
			stats: {
				articlesWritten: 0,
				articlesUnchanged: 0,
				skippedDeleted: 0,
				indexStatus: "unchanged",
			},
		};
	}

	const lawFullText = lawData.law_full_text;
	const lawRoot = asObject(lawFullText);
	if (!lawRoot) {
		throw new ApiError("law_full_text missing or not an object");
	}

	let bodyRoot: JsonObject = lawRoot;
	if (lawRoot.tag === "Law") {
		const children = lawRoot.children;
		if (Array.isArray(children)) {
			for (const c of children) {
				const child = asObject(c);
				if (child?.tag === "LawBody") {
					bodyRoot = child;
					break;
				}
			}
		}
	}

	const articles: ArticleRecord[] = [];
	const indexState = new IndexState();
	const supplementaryParts: string[] = [];

	walkLawBody(bodyRoot, {
		articles,
		indexState,
		includeSupplementary: input.includeSupplementary,
		supplementaryParts,
	});

	const files: GeneratedFile[] = [];
	let articlesWritten = 0;
	let articlesUnchanged = 0;
	let skippedDeleted = 0;

	for (const art of articles) {
		if (art.deleted) {
			skippedDeleted++;
			continue;
		}
		const stem = articleFileStem(lawName, art.num);
		const rel = `${outDir}/${stem}.md`;
		const md = buildArticleMarkdown(
			lawName,
			lawId,
			revisionId,
			enforcedDate,
			aliases,
			art,
		);
		const old = await input.readFile(rel);
		if (old === md) {
			articlesUnchanged++;
		} else {
			articlesWritten++;
			files.push({ relativePath: rel, content: md });
		}
	}

	const indexLines = indexState.lines.map((ln) =>
		ln.replace("{LAW}", lawName),
	);
	const futureNotes = futureRevisionNotes(revisions);
	const indexMd = buildIndexMarkdown(
		lawName,
		lawId,
		lawNum,
		revisionId,
		enforcedDate,
		aliases,
		articles.length,
		futureNotes,
		indexLines,
		pendingCurrentRevisionNotes,
	);
	const oldIndex = await input.readFile(indexRelativePath);
	let indexStatus: "written" | "unchanged" = "unchanged";
	if (oldIndex !== indexMd) {
		indexStatus = "written";
		files.push({ relativePath: indexRelativePath, content: indexMd });
	}

	if (input.includeSupplementary && supplementaryParts.length) {
		const suppMd =
			"---\n" +
			"tags: [種別/附則]\n" +
			`法令名: ${yamlScalar(lawName)}\n` +
			`法令ID: ${lawId}\n` +
			`リビジョンID: ${revisionId}\n` +
			`施行日: ${enforcedDate}\n` +
			`出典: https://laws.e-gov.go.jp/law/${lawId}\n` +
			`生成: ${yamlScalar(GENERATOR_NOTE)}\n` +
			"---\n" +
			`# ${lawName} 附則\n\n` +
			supplementaryParts.join("\n\n") +
			rightsFooter();
		const suppRel = `${outDir}/${lawName}_附則.md`;
		const oldSupp = await input.readFile(suppRel);
		if (oldSupp !== suppMd) {
			files.push({ relativePath: suppRel, content: suppMd });
		}
	}

	const newLedger: Ledger = { ...input.ledger };
	newLedger[lawName] = {
		law_id: lawId,
		aliases,
		folder,
		revision_id: revisionId,
		enforced_date: enforcedDate,
		article_count: articles.length,
		last_synced: nowIso(),
		status: "synced",
	};

	const trashPaths = iterOldFulltextRelativePaths(
		input.outputFolder,
		lawName,
		userInput,
	).filter((p) => p !== indexRelativePath);

	return {
		lawName,
		userInput,
		lawId,
		revisionId,
		officialTitle,
		ledgerKey,
		folder,
		aliases,
		warnings,
		skippedUnchanged: false,
		files,
		ledgerEntry: newLedger[lawName],
		ledgerKeyToWrite: lawName,
		fullLedger: newLedger,
		trashRelativePaths: trashPaths,
		indexRelativePath,
		stats: {
			articlesWritten,
			articlesUnchanged,
			skippedDeleted,
			indexStatus,
		},
	};
}
