import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/* ── helpers ── */

function read(relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

/* ── protocol must / must not contain ── */

const protocolContent = read("prompts/po-shell-protocol.md");

const mustContain = [
  "## Task size",
  "## When something fails",
  "references/routing.md",
];

const mustNotContain = [
  "## Temporary files",
  "## Recovery",
  "## Checklist",
];

for (const anchor of mustContain) {
  test(`protocol contains "${anchor}"`, () => {
    assert.ok(protocolContent.includes(anchor), `Missing anchor: ${anchor}`);
  });
}

for (const anchor of mustNotContain) {
  test(`protocol does NOT contain "${anchor}"`, () => {
    assert.ok(
      !protocolContent.includes(anchor),
      `Anchor still in protocol: ${anchor}`,
    );
  });
}

/* ── routing.md file exists ── */

test("references/routing.md exists on disk", () => {
  const p = path.join(
    root,
    "skills/po-shell-workflow/references/routing.md",
  );
  assert.ok(fs.existsSync(p), "references/routing.md does not exist");
});

/* ── routing.md headings ── */

const routingContent = read(
  "skills/po-shell-workflow/references/routing.md",
);

const routingHeadings = [
  "## Which tool when",
  "## An incident is not the task",
  "## Batch the turn",
  "## Closing a turn",
  "## Ask with a closed set",
];

for (const h of routingHeadings) {
  test(`routing.md contains "${h}"`, () => {
    assert.ok(routingContent.includes(h), `Missing heading: ${h}`);
  });
}

/* ── every *.md in references/ is named in SKILL.md ── */

const referencesDir = path.join(
  root,
  "skills/po-shell-workflow/references",
);
const skillMdContent = read("skills/po-shell-workflow/SKILL.md");

const refFiles = fs
  .readdirSync(referencesDir)
  .filter((f) => f.endsWith(".md"))
  .map((f) => `references/${f}`);

for (const ref of refFiles) {
  test(`SKILL.md names ${ref}`, () => {
    assert.ok(
      skillMdContent.includes(ref),
      `SKILL.md does not name ${ref}`,
    );
  });
}