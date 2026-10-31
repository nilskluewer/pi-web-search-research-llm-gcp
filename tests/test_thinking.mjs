import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Contract: use the requested release defaults; each saved tool setting must reach only
// that tool's Vertex request. "default" must omit thinkingConfig, not send OFF.
// Real model capability/latency is outside these deterministic request tests.
const source = readFileSync(process.env.THINKING_TEST_SOURCE ?? new URL("../extensions/vertex-gemini-search.ts", import.meta.url), "utf8");
let moduleId = 0;

async function load(directory) {
  const code = source
    .replace('import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";', `const getAgentDir = () => ${JSON.stringify(directory)};`)
    .replace('import { Text } from "@earendil-works/pi-tui";', 'const Text = class {};')
    .replace('import { Type } from "typebox";', 'const Type = new Proxy({}, { get: () => () => ({}) });');
  const extension = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(code)).toString("base64")}#${moduleId++}`);
  const commands = new Map();
  const tools = new Map();
  extension.default({ registerCommand: (name, value) => commands.set(name, value), registerTool: (value) => tools.set(value.name, value) });
  const notifications = [];
  const context = { ui: { notify: (message, level) => notifications.push({ message, level }) } };
  return {
    notifications,
    command: (args) => commands.get("search-thinking").handler(args, context),
    execute: (name) => tools.get(name).execute("test", name === "web_fetch" ? { url: "https://example.com/" } : { query: "test" }),
  };
}

async function fixture(fn) {
  const directory = mkdtempSync(join(tmpdir(), "pi-thinking-"));
  const configPath = join(directory, "vertex-gemini-search.json");
  const original = { projectId: "sample-project", region: "eu", models: { short: "test-search", long: "test-research", fetch: "test-fetch" } };
  writeFileSync(configPath, JSON.stringify(original));
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.VERTEX_ACCESS_TOKEN;
  process.env.VERTEX_ACCESS_TOKEN = "test-token";
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({ candidates: [{ content: { parts: [{ text: "Grounded answer" }] } }] });
  };
  try { await fn({ directory, configPath, original, requests, app: await load(directory) }); }
  finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.VERTEX_ACCESS_TOKEN;
    else process.env.VERTEX_ACCESS_TOKEN = previousToken;
    rmSync(directory, { recursive: true, force: true });
  }
}

test("release defaults use the requested models and thinking levels", async () => {
  await fixture(async ({ directory, configPath, requests }) => {
    writeFileSync(configPath, JSON.stringify({ projectId: "sample-project", region: "eu" }));
    const variables = ["GEMINI_MODEL_SHORT", "GEMINI_MODEL_LONG", "GEMINI_MODEL_FETCH"];
    const previous = variables.map((name) => process.env[name]);
    try {
      for (const name of variables) delete process.env[name];
      const app = await load(directory);
      for (const [tool, model, level] of [
        ["web_search", "gemini-3.8-flash", "medium"],
        ["web_research", "gemini-4-argon", "medium"],
        ["web_fetch", "gemini-3.5-flash-lite", "low"],
      ]) {
        const result = await app.execute(tool);
        assert.equal(result.details.model, model);
        assert.equal(result.details.thinkingLevel, level);
        assert.ok(result.details.endpoint.endsWith(`/models/${model}:generateContent`));
        assert.deepEqual(requests.at(-1).generationConfig.thinkingConfig, { thinkingLevel: level.toUpperCase() });
      }
    } finally {
      variables.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    }
  });
});

test("all tools accept each level, persist it, and send the exact Vertex field", async () => {
  await fixture(async ({ app, requests, configPath, original, directory }) => {
    for (const [tool, key] of [["web_search", "short"], ["web_research", "long"], ["web_fetch", "fetch"]]) {
      for (const level of ["minimal", "low", "medium", "high", "default"]) {
        await app.command(`${tool} ${level}`);
        assert.equal(app.notifications.at(-1).level, "info");
        const saved = JSON.parse(readFileSync(configPath, "utf8"));
        assert.equal(saved.thinking[key], level);
        assert.deepEqual(saved.models, original.models);
        assert.equal(saved.projectId, original.projectId);
        assert.equal(saved.region, original.region);
        const result = await app.execute(tool);
        assert.equal(result.details.model, original.models[key]);
        assert.equal(result.details.thinkingLevel, level);
        const generation = requests.at(-1).generationConfig;
        assert.equal(Object.hasOwn(generation, "thinkingConfig"), level !== "default");
        if (level !== "default") assert.deepEqual(generation.thinkingConfig, { thinkingLevel: level.toUpperCase() });
      }
    }
    await app.command("web_search low");
    await app.command("web_research medium");
    await app.command("web_fetch minimal");
    const reloaded = await load(directory);
    for (const [tool, level] of [["web_search", "low"], ["web_research", "medium"], ["web_fetch", "minimal"]]) {
      assert.equal((await reloaded.execute(tool)).details.thinkingLevel, level);
      assert.deepEqual(requests.at(-1).generationConfig.thinkingConfig, { thinkingLevel: level.toUpperCase() });
    }
  });
});

test("status and invalid arguments do not change saved or active settings", async () => {
  await fixture(async ({ app, configPath }) => {
    const before = readFileSync(configPath, "utf8");
    for (const args of ["", "status"]) {
      await app.command(args);
      assert.match(app.notifications.at(-1).message, /web_search: medium, web_research: medium, web_fetch: low/);
    }
    for (const args of ["web_search", "web_search turbo", "unknown low", "__proto__ low", "web_fetch low extra", "status high"]) {
      await app.command(args);
      assert.equal(app.notifications.at(-1).level, "error", args);
      assert.equal(readFileSync(configPath, "utf8"), before);
    }
    assert.equal((await app.execute("web_search")).details.thinkingLevel, "medium");
  });
});

test("failed persistence does not change the active thinking level", async () => {
  await fixture(async ({ app, configPath }) => {
    rmSync(configPath);
    mkdirSync(configPath);
    await app.command("web_search low");
    assert.equal(app.notifications.at(-1).level, "error");
    assert.match(app.notifications.at(-1).message, /not saved/);
    assert.equal((await app.execute("web_search")).details.thinkingLevel, "medium");
  });
});
