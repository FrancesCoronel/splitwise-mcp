// Release hygiene: versions stay in sync and every version has changelog notes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changelogSection } from "../scripts/changelog-section.mjs";

const root = join(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");

describe("release", () => {
  it("reports the package.json version from the MCP server", () => {
    const src = readFileSync(join(root, "api/mcp.ts"), "utf8");
    expect(src).toContain(`version: "${pkg.version}"`);
  });

  it("has CHANGELOG notes for the current version", () => {
    expect(changelogSection(changelog, pkg.version)).toMatch(/### /);
  });

  it("extracts exactly one section", () => {
    const notes = changelogSection(changelog, "1.2.0");
    expect(notes).toContain("Write tools");
    expect(notes).not.toContain("Repeating expenses");
    expect(notes).not.toContain("[1.0.0]:");
    expect(() => changelogSection(changelog, "9.9.9")).toThrow(/no section/);
  });
});
