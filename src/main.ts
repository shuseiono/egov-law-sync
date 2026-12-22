import {
	App,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	normalizePath,
	requestUrl,
} from "obsidian";
import {
	API_BASE,
	AmbiguousLawError,
	ApiError,
	Ledger,
	LawSummary,
	RequestFn,
	SyncPlan,
	USER_AGENT,
	buildSyncPlan,
	coerceJsonValue,
	formatCandidateLine,
	parseLedger,
	resolveLawRecord,
	searchLaws,
	serializeLedger,
} from "./egov";

interface EgovLawSyncSettings {
	outputFolder: string;
	includeSupplementary: boolean;
	trashOldFulltext: boolean;
}

const DEFAULT_SETTINGS: EgovLawSyncSettings = {
	outputFolder: "法文",
	includeSupplementary: false,
	trashOldFulltext: true,
};

function parsePartialSettings(raw: unknown): Partial<EgovLawSyncSettings> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const obj = raw as Record<string, unknown>;
	const partial: Partial<EgovLawSyncSettings> = {};
	if (typeof obj.outputFolder === "string") {
		partial.outputFolder = obj.outputFolder;
	}
	if (typeof obj.includeSupplementary === "boolean") {
		partial.includeSupplementary = obj.includeSupplementary;
	}
	if (typeof obj.trashOldFulltext === "boolean") {
		partial.trashOldFulltext = obj.trashOldFulltext;
	}
	return partial;
}

const LEDGER_NAME = "_laws.json";

export default class EgovLawSyncPlugin extends Plugin {
	settings: EgovLawSyncSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new EgovLawSyncSettingTab(this.app, this));

		this.addCommand({
			id: "sync-law",
			name: "Sync law",
			callback: () => {
				new SyncLawModal(this.app, this).open();
			},
		});

		this.addCommand({
			id: "search-laws",
			name: "Search laws",
			callback: () => {
				new SearchLawsModal(this.app, this).open();
			},
		});

		this.addCommand({
			id: "update-all-synced-laws",
			name: "Update all synced laws",
			callback: () => {
				void this.updateAllSyncedLaws();
			},
		});
	}

	createRequestFn(): RequestFn {
		return async (path, params) => {
			let url = `${API_BASE}${path}`;
			if (params) {
				const qs = new URLSearchParams(params).toString();
				url = `${url}?${qs}`;
			}
			const resp = await requestUrl({
				url,
				headers: {
					Accept: "application/json",
					"User-Agent": USER_AGENT,
				},
				throw: false,
			});
			if (resp.status >= 400) {
				throw new ApiError(
					`HTTP ${resp.status} from ${url} / HTTP ${resp.status}`,
					resp.status,
				);
			}
			const json: unknown = resp.json;
			if (json === null || json === undefined) {
				const text = resp.text?.slice(0, 200) ?? "";
				throw new ApiError(`Non-JSON response from ${url}: ${text}`);
			}
			return coerceJsonValue(json);
		};
	}

	async loadSettings(): Promise<void> {
		const raw: unknown = await this.loadData();
		const saved = parsePartialSettings(raw);
		this.settings = { ...DEFAULT_SETTINGS, ...saved };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	outputBase(): string {
		return normalizePath(this.settings.outputFolder);
	}

	ledgerPath(): string {
		return normalizePath(`${this.outputBase()}/${LEDGER_NAME}`);
	}

	async readVaultText(path: string): Promise<string | null> {
		const norm = normalizePath(path);
		const file = this.app.vault.getAbstractFileByPath(norm);
		if (file instanceof TFile) {
			return this.app.vault.read(file);
		}
		return null;
	}

	async ensureFolder(path: string): Promise<void> {
		const norm = normalizePath(path);
		if (!this.app.vault.getAbstractFileByPath(norm)) {
			await this.app.vault.createFolder(norm);
		}
	}

	async writeIfChanged(
		relativePath: string,
		content: string,
	): Promise<"written" | "unchanged"> {
		const norm = normalizePath(relativePath);
		const parent = norm.split("/").slice(0, -1).join("/");
		if (parent) {
			await this.ensureFolder(parent);
		}
		const existing = this.app.vault.getAbstractFileByPath(norm);
		if (existing instanceof TFile) {
			const old = await this.app.vault.read(existing);
			if (old === content) {
				return "unchanged";
			}
			await this.app.vault.modify(existing, content);
			return "written";
		}
		await this.app.vault.create(norm, content);
		return "written";
	}

	async loadLedger(): Promise<Ledger> {
		const raw = await this.readVaultText(this.ledgerPath());
		return parseLedger(raw);
	}

	async saveLedger(ledger: Ledger): Promise<void> {
		const content = serializeLedger(ledger);
		await this.writeIfChanged(this.ledgerPath(), content);
	}

	async trashLegacyFulltext(
		plan: SyncPlan,
		indexExists: boolean,
	): Promise<void> {
		if (!this.settings.trashOldFulltext) {
			return;
		}
		if (!indexExists) {
			return;
		}
		const base = this.outputBase();
		for (const rel of plan.trashRelativePaths) {
			const norm = normalizePath(rel);
			if (!norm.startsWith(`${base}/`)) {
				continue;
			}
			const rest = norm.slice(base.length + 1);
			if (rest.includes("/")) {
				continue;
			}
			const file = this.app.vault.getAbstractFileByPath(norm);
			if (!(file instanceof TFile)) {
				continue;
			}
			await this.app.fileManager.trashFile(file);
		}
	}

	async applySyncPlan(plan: SyncPlan): Promise<void> {
		for (const w of plan.warnings) {
			new Notice(w, 8000);
		}

		if (plan.skippedUnchanged) {
			const indexFile = this.app.vault.getAbstractFileByPath(
				normalizePath(plan.indexRelativePath),
			);
			const indexExists = indexFile instanceof TFile;
			await this.trashLegacyFulltext(plan, indexExists);
			new Notice(
				`変更なし（リビジョン同一）/ Unchanged: ${plan.lawName}`,
				5000,
			);
			return;
		}

		await this.ensureFolder(this.outputBase());
		await this.ensureFolder(
			normalizePath(`${this.outputBase()}/${plan.folder}`),
		);

		for (const f of plan.files) {
			await this.writeIfChanged(f.relativePath, f.content);
		}

		await this.saveLedger(plan.fullLedger);

		const indexFile = this.app.vault.getAbstractFileByPath(
			normalizePath(plan.indexRelativePath),
		);
		const indexExists = indexFile instanceof TFile;
		await this.trashLegacyFulltext(plan, indexExists);

		const s = plan.stats;
		new Notice(
			`同期完了 / Synced ${plan.lawName}: 新規・更新 ${s.articlesWritten} 条, index ${s.indexStatus}, 削除条 ${s.skippedDeleted}`,
			8000,
		);
	}

	async syncLaw(
		lawNameInput: string,
		aliases: string[],
		pick?: number,
	): Promise<void> {
		try {
			await this.syncLawInner(lawNameInput, aliases, pick);
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`同期失敗 / Sync failed: ${msg}`, 10000);
			throw e;
		}
	}

	private async syncLawInner(
		lawNameInput: string,
		aliases: string[],
		pick?: number,
	): Promise<void> {
		const request = this.createRequestFn();
		const ledger = await this.loadLedger();

		const plan = await buildSyncPlan(request, {
			outputFolder: this.outputBase(),
			lawNameInput,
			cliAliases: aliases,
			includeSupplementary: this.settings.includeSupplementary,
			force: false,
			pick,
			ledger,
			readFile: (p) => this.readVaultText(p),
		});

		await this.applySyncPlan(plan);
	}

	async updateAllSyncedLaws(): Promise<void> {
		const request = this.createRequestFn();
		let ledger = await this.loadLedger();
		const keys = Object.keys(ledger);
		if (!keys.length) {
			new Notice("台帳に法令がありません / Ledger empty", 5000);
			return;
		}

		let ok = 0;
		let skipped = 0;
		const errors: string[] = [];

		for (const key of keys) {
			try {
				const plan = await buildSyncPlan(request, {
					outputFolder: this.outputBase(),
					lawNameInput: key,
					cliAliases: [],
					includeSupplementary: this.settings.includeSupplementary,
					force: false,
					ledger,
					readFile: (p) => this.readVaultText(p),
				});
				ledger = plan.fullLedger;
				if (plan.skippedUnchanged && !plan.warnings.length) {
					skipped++;
					continue;
				}
				await this.applySyncPlan(plan);
				ledger = await this.loadLedger();
				ok++;
			} catch (e) {
				const msg = e instanceof Error ? e.message : String(e);
				errors.push(`${key}: ${msg}`);
			}
		}

		if (errors.length) {
			new Notice(
				`一部失敗 / Errors: ${errors.slice(0, 2).join("; ")}`,
				10000,
			);
		}
		new Notice(
			`一括更新: 同期 ${ok}, スキップ ${skipped} / Bulk: synced ${ok}, skipped ${skipped}`,
			8000,
		);
	}
}

class EgovLawSyncSettingTab extends PluginSettingTab {
	plugin: EgovLawSyncPlugin;

	constructor(app: App, plugin: EgovLawSyncPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("e-Gov Law Sync").setHeading();

		new Setting(containerEl)
			.setName("Output folder / 出力フォルダ")
			.setDesc("法令ノートの保存先（既定: 法文）")
			.addText((text) =>
				text
					.setPlaceholder("法文")
					.setValue(this.plugin.settings.outputFolder)
					.onChange(async (value) => {
						this.plugin.settings.outputFolder =
							value.trim() || "法文";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Include supplementary / 附則を含める")
			.setDesc("附則を別ファイルとして生成します")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.includeSupplementary)
					.onChange(async (value) => {
						this.plugin.settings.includeSupplementary = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Trash old full-text / 旧全文をゴミ箱へ")
			.setDesc(
				"同期成功後、出力フォルダ直下の旧い単一全文 Markdown をゴミ箱へ移動（法令フォルダ内は対象外）",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.trashOldFulltext)
					.onChange(async (value) => {
						this.plugin.settings.trashOldFulltext = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}

class LawCandidateModal extends Modal {
	plugin: EgovLawSyncPlugin;
	candidates: LawSummary[];
	onPick: (law: LawSummary) => void;

	constructor(
		app: App,
		plugin: EgovLawSyncPlugin,
		candidates: LawSummary[],
		onPick: (law: LawSummary) => void,
	) {
		super(app);
		this.plugin = plugin;
		this.candidates = candidates;
		this.onPick = onPick;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("egov-law-sync-modal");
		contentEl.createEl("h2", {
			text: "法令を選択 / Pick a law",
		});
		contentEl.createEl("p", {
			text: "複数の法令が該当しました。クリックして選択してください。",
		});

		const list = contentEl.createDiv({ cls: "egov-law-sync-candidates" });
		this.candidates.forEach((law, i) => {
			const btn = list.createEl("button", { cls: "egov-law-sync-candidate" });
			btn.createEl("div", {
				cls: "egov-law-sync-candidate-title",
				text: formatCandidateLine(i + 1, law),
			});
			btn.addEventListener("click", () => {
				this.close();
				this.onPick(law);
			});
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class SyncLawModal extends Modal {
	plugin: EgovLawSyncPlugin;

	constructor(app: App, plugin: EgovLawSyncPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("egov-law-sync-modal");
		contentEl.createEl("h2", { text: "法令を同期 / Sync law" });

		let lawName = "";
		let aliasesRaw = "";

		new Setting(contentEl)
			.setName("法令名 / Law name")
			.setDesc("正式名称・略称・ビルトイン別名")
			.addText((text) =>
				text.setPlaceholder("刑法").onChange((v) => {
					lawName = v.trim();
				}),
			);

		new Setting(contentEl)
			.setName("別名 / Aliases")
			.setDesc("スペース区切りで追加")
			.addText((text) =>
				text.setPlaceholder("Penal Code").onChange((v) => {
					aliasesRaw = v.trim();
				}),
			);

		new Setting(contentEl).addButton((btn) =>
			btn
				.setButtonText("同期 / Sync")
				.setCta()
				.onClick(() => {
					void this.submit(lawName, aliasesRaw);
				}),
		);
	}

	async submit(lawName: string, aliasesRaw: string): Promise<void> {
		if (!lawName) {
			new Notice("法令名を入力してください / Enter a law name", 4000);
			return;
		}
		const aliases = aliasesRaw
			? aliasesRaw.split(/\s+/).filter(Boolean)
			: [];
		const request = this.plugin.createRequestFn();

		try {
			const resolved = await resolveLawRecord(request, lawName);
			if (resolved.officialTitle !== lawName) {
				new Notice(
					`解決: ${lawName} → ${resolved.officialTitle}`,
					5000,
				);
			}
			this.close();
			await this.plugin.syncLaw(lawName, aliases);
		} catch (e) {
			if (e instanceof AmbiguousLawError) {
				this.close();
				new LawCandidateModal(
					this.app,
					this.plugin,
					e.candidates,
					(law) => {
						const pick = e.candidates.indexOf(law) + 1;
						void this.plugin.syncLaw(lawName, aliases, pick);
					},
				).open();
				return;
			}
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`エラー / Error: ${msg}`, 8000);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class SearchLawsModal extends Modal {
	plugin: EgovLawSyncPlugin;

	constructor(app: App, plugin: EgovLawSyncPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("egov-law-sync-modal");
		contentEl.createEl("h2", { text: "法令を検索 / Search laws" });

		let query = "";

		new Setting(contentEl)
			.setName("検索語 / Query")
			.addText((text) =>
				text.setPlaceholder("個人情報").onChange((v) => {
					query = v.trim();
				}),
			);

		new Setting(contentEl).addButton((btn) =>
			btn
				.setButtonText("検索 / Search")
				.setCta()
				.onClick(() => {
					void this.runSearch(query);
				}),
		);
	}

	async runSearch(query: string): Promise<void> {
		if (!query) {
			new Notice("検索語を入力してください", 4000);
			return;
		}
		const request = this.plugin.createRequestFn();
		try {
			const candidates = await searchLaws(request, query);
			if (!candidates.length) {
				new Notice(`該当なし / No results: ${query}`, 5000);
				return;
			}
			this.close();
			new LawCandidateModal(
				this.app,
				this.plugin,
				candidates,
				() => {
					new Notice("候補を表示しました / Listed candidates", 3000);
				},
			).open();
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`エラー / Error: ${msg}`, 8000);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
