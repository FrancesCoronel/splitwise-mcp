#!/usr/bin/env node
// Prints one version's section of CHANGELOG.md (without its heading), for release notes.
//   node scripts/changelog-section.mjs 1.3.0
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function changelogSection(text, version) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start === -1) throw new Error(`CHANGELOG.md has no section for ${version}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## [") || /^\[[^\]]+\]: /.test(l));
  const body = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
  if (!body) throw new Error(`CHANGELOG.md section for ${version} is empty`);
  return body;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2];
  if (!version) { console.error("Usage: changelog-section.mjs <version>"); process.exit(1); }
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  console.log(changelogSection(changelog, version));
}
