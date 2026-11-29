import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFIRM_ALLOW,
  CONFIRM_DENY,
  destructiveTitle,
  guardLabel,
  planApprovalTitle,
  previewCommand,
  confirmDestructive,
} from "../src/confirm.js";

const verdict = { key: "rmRecursive", targets: ["build/"] };

test("allows only an explicit allow answer", async () => {
  const ctx = { hasUI: true, ui: { select: async () => CONFIRM_ALLOW } };
  assert.equal(await confirmDestructive(ctx, verdict, { command: "rm -rf build/" }), true);

  const denied = { hasUI: true, ui: { select: async () => CONFIRM_DENY } };
  assert.equal(await confirmDestructive(denied, verdict, { command: "rm -rf build/" }), false);
});

test("fails closed without a usable UI", async () => {
  assert.equal(await confirmDestructive({ hasUI: false, ui: { select: async () => CONFIRM_ALLOW } }, verdict, {}), false);
  assert.equal(await confirmDestructive({ hasUI: true }, verdict, {}), false);
  assert.equal(await confirmDestructive({ hasUI: true, ui: { select: async () => "otra cosa" } }, verdict, {}), false);
  assert.equal(await confirmDestructive({ hasUI: true, ui: { select: async () => { throw new Error("cancelled"); } } }, verdict, {}), false);
  assert.equal(await confirmDestructive(undefined, verdict, {}), false);
});

test("the destructive dialogue has a title in words, never the raw guard key", () => {
  const title = destructiveTitle(verdict, { command: "rm -rf   build/" });
  assert.match(title, /^Allow destructive command · recursive delete · build\//);
  assert.match(title, /rm -rf build\//);
  assert.ok(!title.includes("rmRecursive"));

  assert.match(destructiveTitle({ key: "gitResetHard" }, { command: "reset" }), /hard reset \(discards changes\)/);
  assert.match(destructiveTitle({ key: "destructiveSql" }, { command: 'sqlite3 x "DROP TABLE y"' }), /SQL that deletes data/);
  assert.match(destructiveTitle({ key: "unknownKey" }, { command: "x" }), /destructive command/);
  assert.equal(guardLabel("findDelete"), "bulk delete with find");
});

test("the plan dialogue shows the whole task, plan included", () => {
  const task = {
    title: "Delegación real",
    scope: "Escribir los worker missions",
    outOfScope: "Cambiar el policy gate",
    plan: "1. U1 roles\n2. U2 superficies\n3. U3 perfil\n",
    planSummary: "5 unidades: roles, superficies, cap, perfil y docs.",
    delegation: "delegate-writes",
    risk: "high",
  };
  const title = planApprovalTitle(task);
  assert.match(title, /^Approve plan · Delegación real\n/);
  assert.ok(title.includes("scope: Escribir los worker missions"));
  assert.ok(title.includes("fuera de scope: Cambiar el policy gate"));
  assert.ok(title.includes("plan:\n1. U1 roles\n2. U2 superficies\n3. U3 perfil"));
  assert.ok(title.includes("delegación: delegate-writes · riesgo: high"));

  // A long plan is cut with a note of what is left, never silently.
  const big = { title: "X", plan: "largo ".repeat(600) };
  const cut = planApprovalTitle(big);
  assert.ok(cut.includes("(+"), "the cut is announced");
  assert.match(cut, /\(\+\d+ caracteres\)/);
  assert.ok(cut.length < 3000, "the dialog stays bounded");

  // Without a plan, the summary speaks; with nothing, the dialog says so.
  assert.match(planApprovalTitle({ title: "Sin resumen", planSummary: "5 unidades" }), /\nresumen: 5 unidades/);
  assert.match(planApprovalTitle({ title: "Vacía" }), /\n\(sin plan guardado\)/);
  assert.equal(planApprovalTitle(undefined), "Approve plan · task\n(sin plan guardado)\ndelegación: inline · riesgo: high");
});

test("previews are single-line and bounded", () => {
  assert.equal(previewCommand({ command: "  echo   hola  " }), "echo hola");
  assert.equal(previewCommand({ command: "x".repeat(400) }).length, 241);
  assert.equal(previewCommand({}), "");
});
