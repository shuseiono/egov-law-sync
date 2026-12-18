import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

function readJson(rel) {
	return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
}

const manifest = readJson("manifest.json");
const versions = readJson("versions.json");
const pkg = readJson("package.json");

const errors = [];

if (manifest.id !== "egov-law-sync") {
	errors.push(`manifest.id mismatch: ${manifest.id}`);
}
if (manifest.version !== pkg.version) {
	errors.push(
		`version mismatch manifest=${manifest.version} package=${pkg.version}`,
	);
}
if (versions[manifest.version] !== manifest.minAppVersion) {
	errors.push(
		`versions.json[${manifest.version}] must equal minAppVersion ${manifest.minAppVersion}`,
	);
}
if (pkg.scripts?.test !== "node test/smoke.mjs") {
	errors.push("package.json scripts.test must run smoke.mjs");
}

const egovSrc = fs.readFileSync(path.join(root, "src/egov.ts"), "utf8");
const abbrKeys = ["憲法", "個情法", "民訴法", "マイナンバー法"];
for (const key of abbrKeys) {
	if (!egovSrc.includes(`${key}:`) && !egovSrc.includes(`'${key}'`)) {
		errors.push(`src/egov.ts missing abbreviation key: ${key}`);
	}
}
if (!egovSrc.includes("BUILTIN_ALIASES")) {
	errors.push("src/egov.ts missing BUILTIN_ALIASES");
}
if (!egovSrc.includes(`egov-law-sync/${manifest.version}`)) {
	errors.push(
		`src/egov.ts USER_AGENT must contain manifest version ${manifest.version}`,
	);
}
if (!egovSrc.includes("PreviousEnforced fallback")) {
	errors.push("src/egov.ts missing PreviousEnforced fallback marker");
}

if (errors.length) {
	console.error("smoke test FAILED:");
	for (const e of errors) console.error(" -", e);
	process.exit(1);
}
console.log("smoke test OK");
