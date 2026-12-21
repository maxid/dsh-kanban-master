import test from "node:test";
import assert from "node:assert/strict";
import { rewriteLegacyTaskPrompt } from "../lib/host/prompt-migration.js";

test("legacy imported prompt taskboard_* tool names rewrite to kanban_* while source-repo names stay", () => {
  const before = "开工先 taskboard_get 并读评论，再 taskboard_execution_report；参考 dsh-taskboard 旧仓库。通配 taskboard_* 也转。";
  const out = rewriteLegacyTaskPrompt(before);
  assert.equal(out.changed, true);
  assert.equal(out.prompt, "开工先 kanban_get 并读评论，再 kanban_execution_report；参考 dsh-taskboard 旧仓库。通配 kanban_* 也转。");
  assert.equal(out.prompt.includes("taskboard_"), false);
  assert.equal(out.prompt.includes("dsh-taskboard"), true);
  assert.deepEqual(rewriteLegacyTaskPrompt(out.prompt), { prompt: out.prompt, changed: false });
});
