import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("always-on prompts stay within their byte budget", () => {
  for (const [file, cap] of [
    ["prompts/po-shell-protocol.md", 7700],
    ["skills/po-shell-workflow/SKILL.md", 2600],
  ]) {
    const bytes = fs.readFileSync(path.join(root, file)).length;
    assert.ok(bytes <= cap, `${file} is ${bytes} B, exceeds the ${cap} B budget`);
  }
});