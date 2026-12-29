import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { newestFirst, isLegacy, isRetired } from "../extensions/model-policy.ts";

test("shared model ordering handles numerical versions, previews and aliases", () => {
  const ids = ["gemini-pro-latest", "gemini-3.8-flash", "gemini-4-neon", "gemini-3.10-flash", "gemini-5-pro-preview", "gemini-4-helium"];
  assert.deepEqual(newestFirst(ids, id => id), [ids[5], ids[2], ids[3], ids[1], ids[4], ids[0]]);
  for (const prefix of ["gemini-decision-", "gemini-nano-banana-"]) {
    assert.equal(newestFirst(["2", "10", "1"], v => prefix + v)[0], "10");
    assert.equal(isLegacy(prefix + "2"), false);
  }
  assert.equal(isLegacy("gemini-2.5-pro"), true);
  assert.equal(isRetired({launchStage: "DEPRECATED"}), true);
});

test("model picker policy matches adjacent provider checkouts when present", () => {
  const policy = readFileSync(new URL("../extensions/model-policy.ts", import.meta.url), "utf8");
  for (const path of ["pi-gcp-agent-platform/extensions/gcp-agent-platform", "pi-gemini-developer-api/extensions"]) {
    const dir = new URL("../../" + path + "/", import.meta.url);
    if (existsSync(dir)) assert.equal(readFileSync(new URL("model-policy.ts", dir), "utf8"), policy);
  }
});

import { orderedModels } from "../extensions/search-order.ts";

test("search ranks versions before preview status and dates before names", () => {
  const gemini = ["gemini-4-pro-preview", "gemini-3.10-flash", "gemini-3.5-flash", "gemini-pro-latest"];
  const claude = ["claude-sonnet-5-6", "claude-opus-5-5@20260201", "claude-haiku-5-5@20260101", "claude-3-7-sonnet@20250219"];
  for (const ids of [gemini, claude]) assert.deepEqual(orderedModels([...ids].reverse()), ids);
});
