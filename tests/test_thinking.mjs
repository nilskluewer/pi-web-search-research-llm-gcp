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
    .replace(/^import \{ getAgentDir,.*\} from "@earendil-works\/pi-coding-agent";$/m, `const getAgentDir = () => ${JSON.stringify(directory)};`)
    .replace('"./gemini-developer.ts"', JSON.stringify(new URL('../extensions/gemini-developer.ts', import.meta.url).href))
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
    command: (args, name = "search-thinking", ctx = context) => commands.get(name).handler(args, ctx),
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
  const network = [];
  globalThis.fetch = async (url, options) => {
    network.push({url: String(url), options});
    if (!options.body) return Response.json({models: []});
    requests.push(JSON.parse(options.body));
    return Response.json({ candidates: [{ content: { parts: [{ text: "Grounded answer" }] } }] });
  };
  try { await fn({ directory, configPath, original, requests, network, app: await load(directory) }); }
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

test("unified search keeps backend credentials, requests, and settings isolated", async () => {
  await fixture(async ({ directory, configPath, original, network, requests }) => {
    const developerPath = join(directory, "gemini-search.json");
    writeFileSync(developerPath, JSON.stringify({web_search: {model: "gemini-3.1-flash-lite", thinking: "low"}}));
    const previousKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    writeFileSync(join(directory, "auth.json"), JSON.stringify({gemini: {key: "developer-key"}}));
    try {
      const app = await load(directory);
      assert.match((await app.execute("web_search")).content[0].text, /Choose a Gemini backend/);
      assert.equal(network.length, 0);
      await app.command("developer", "search-backend");
      await app.command("flex", "search-pricing");
      assert.match(app.notifications.at(-1).message, /Standard only/);
      const result = await app.execute("web_search");
      assert.equal(result.details.backend, "developer");
      assert.equal(result.details.model, "gemini-3.1-flash-lite");
      assert.equal(result.details.thinkingLevel, "low");
      assert.equal(result.details.cost, undefined);
      assert.match(network.at(-1).url, /^https:\/\/generativelanguage.googleapis.com\//);
      assert.deepEqual(network.at(-1).options.headers, {
        "Content-Type": "application/json", "X-Goog-Api-Key": "developer-key",
      });
      assert.equal(requests.at(-1).serviceTier, undefined);
      assert.equal(requests.at(-1).labels, undefined);
      await app.command("web_search gemini-2.5-flash", "search-model");
      const developerTool = await (await load(directory)).execute("web_search");
      assert.equal(developerTool.details.model, "gemini-2.5-flash");
      assert.equal(requests.at(-1).generationConfig.thinkingConfig, undefined);
      const page = await app.execute("web_fetch");
      assert.equal(page.details.backend, "developer");
      assert.deepEqual(requests.at(-1).tools, [{url_context: {}}]);
      assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), original);
      await app.command("vertex", "search-backend");
      const vertex = await (await load(directory)).execute("web_search");
      assert.equal(vertex.details.backend, "vertex");
      assert.match(network.at(-1).url, /aiplatform\.eu\.rep\.googleapis\.com/);
      assert.equal(network.at(-1).options.headers.Authorization, "Bearer test-token");
      assert.equal(network.at(-1).options.headers["X-Goog-Api-Key"], undefined);
      assert.equal(JSON.parse(readFileSync(developerPath, "utf8")).web_search.model, "gemini-2.5-flash");
    } finally {
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });
});

test("Developer setup displays a paginated catalog, keeps manual entry, and writes nothing when cancelled", async () => {
  await fixture(async ({ directory, app }) => {
    const previousKey = process.env.GEMINI_API_KEY;
    const originalFetch = globalThis.fetch;
    process.env.GEMINI_API_KEY = "developer-key";
    const calls = [];
    const developerPath = join(directory, "gemini-search.json");
    const selectionPath = join(directory, "web-search-research.json");
    globalThis.fetch = async (url, options) => {
      calls.push(url.searchParams.get("pageToken"));
      assert.deepEqual(options.headers, { "X-Goog-Api-Key": "developer-key" });
      const model = (id, method = "generateContent") => ({ name: `models/${id}`, supportedGenerationMethods: [method] });
      if (url.searchParams.has("pageToken")) {
        return Response.json({models: [model("gemini-2.5-flash"), model("gemini-image-generation")]});
      }
      return Response.json({models: [model("gemini-2.5-flash"), model("gemini-2.5-flash-lite"), model("gemini-embedding", "embedContent")], nextPageToken: "second"});
    };
    try {
      const label = "Gemini Developer API (API key)";
      const prompts = [];
      let choices = [label, "gemini-2.5-flash", "Keep default", undefined];
      const ctx = {hasUI: true, ui: {
        select: async (title, items) => {
          prompts.push({ title, items });
          const choice = choices.shift();
          if (choice !== undefined) assert.ok(items.includes(choice));
          return choice;
        },
        input: async () => { throw new Error("catalog selection should not prompt for text"); },
        notify: (message, level) => { assert.notEqual(level, "error", message); },
      }};
      await app.command("", "setup-search", ctx);
      assert.deepEqual(calls, [null, "second"]);
      assert.deepEqual(prompts[1].items, ["Keep gemini-2.5-flash-lite", "gemini-2.5-flash", "Enter a model ID manually…"]);
      assert.throws(() => readFileSync(developerPath), {code: "ENOENT"});
      assert.throws(() => readFileSync(selectionPath), {code: "ENOENT"});
      choices = [label, "gemini-2.5-flash", "Keep default", "Keep gemini-2.5-flash", "Keep default", "Keep gemini-2.5-flash-lite", "Keep default"];
      await app.command("", "setup-search", ctx);
      assert.equal(JSON.parse(readFileSync(developerPath, "utf8")).web_search.model, "gemini-2.5-flash");
      assert.deepEqual(JSON.parse(readFileSync(selectionPath, "utf8")), { backend: "developer" });
    } finally {
      globalThis.fetch = originalFetch;
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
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
