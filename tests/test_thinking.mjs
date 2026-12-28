import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

// Contract: never choose a model implicitly; each saved tool setting must reach only
// that tool's Vertex request. "default" must omit thinkingConfig, not send OFF.
// Real model capability/latency is outside these deterministic request tests.
const source = readFileSync(process.env.THINKING_TEST_SOURCE ?? new URL("../extensions/vertex-gemini-search.ts", import.meta.url), "utf8");
let moduleId = 0;

async function load(directory, managed = () => undefined) {
  const code = source
    .replace(/^import \{ getAgentDir,.*\} from "@earendil-works\/pi-coding-agent";$/m, `const getAgentDir = () => ${JSON.stringify(directory)}; class BorderedLoader { controller = new AbortController(); signal = this.controller.signal; cancel() { this.controller.abort(); this.onAbort(); } }`)
    .replace('"./model-policy.ts"', JSON.stringify(new URL('../extensions/model-policy.ts', import.meta.url).href))
    .replace('"./gemini-developer.ts"', JSON.stringify(new URL('../extensions/gemini-developer.ts', import.meta.url).href))
    .replace('"./claude-search.ts"', JSON.stringify(new URL('../extensions/claude-search.ts', import.meta.url).href))
    .replace('import { Text } from "@earendil-works/pi-tui";', 'const Text = class {};')
    .replace('import { Type } from "typebox";', 'const Type = new Proxy({}, { get: () => () => ({}) });');
  const extension = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(code)).toString("base64")}#${moduleId++}`);
  const commands = new Map();
  const tools = new Map();
  extension.default({ events: { emit(name, reply) {
    assert.equal(name, "nilskluewer:gcp-search:v1");
    reply(managed());
  } }, registerCommand: (name, value) => commands.set(name, value), registerTool: (value) => tools.set(value.name, value) });
  const notifications = [];
  const context = { ui: { notify: (message, level) => notifications.push({ message, level }) } };
  return {
    notifications,
    command: (args, name = "search-thinking", ctx = context) => commands.get(name).handler(args, ctx),
    execute: (name, signal, query = "test") => tools.get(name).execute("test", name === "web_fetch" ? { url: "https://example.com/" } : { query }, signal),
  };
}

async function fixture(fn) {
  const directory = mkdtempSync(join(tmpdir(), "pi-thinking-"));
  const configPath = join(directory, "vertex-gemini-search.json");
  const original = { projectId: "sample-project", region: "eu", models: { short: "test-search", long: "test-research", fetch: "test-fetch" } };
  writeFileSync(configPath, JSON.stringify(original));
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.VERTEX_ACCESS_TOKEN;
  const previousKey = process.env.GEMINI_API_KEY;
  const previousProject = process.env.VERTEX_PROJECT_ID;
  delete process.env.GEMINI_API_KEY;
  delete process.env.VERTEX_PROJECT_ID;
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
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousProject !== undefined) process.env.VERTEX_PROJECT_ID = previousProject;
    if (previousToken === undefined) delete process.env.VERTEX_ACCESS_TOKEN;
    else process.env.VERTEX_ACCESS_TOKEN = previousToken;
    rmSync(directory, { recursive: true, force: true });
  }
}

test("unconfigured tools make no requests; explicit environment models survive reset and reload", async () => {
  await fixture(async ({ directory, configPath, network, requests }) => {
    writeFileSync(configPath, JSON.stringify({ projectId: "sample-project", region: "eu" }));
    const variables = ["GEMINI_MODEL_SHORT", "GEMINI_MODEL_LONG", "GEMINI_MODEL_FETCH"];
    const previous = variables.map(name => process.env[name]);
    try {
      for (const name of variables) delete process.env[name];
      for (const backend of ["vertex", "developer"]) {
        writeFileSync(join(directory, "web-search-research.json"), JSON.stringify({backend}));
        const app = await load(directory);
        for (const tool of ["web_search", "web_research", "web_fetch"]) {
          await assert.rejects(app.execute(tool), /not configured.*\/search-setup/);
        }
        await app.command("status", "search-model");
        assert.match(app.notifications.at(-1).message, /web_search: Not configured/);
      }
      assert.equal(network.length, 0);
      rmSync(join(directory, "web-search-research.json"));
      process.env.GEMINI_MODEL_SHORT = "gemini-env";
      const app = await load(directory);
      await app.command("web_search gemini-saved", "search-model");
      assert.equal((await app.execute("web_search")).details.model, "gemini-saved");
      await app.command("web_search default", "search-model");
      for (const instance of [app, await load(directory)]) {
        assert.equal((await instance.execute("web_search")).details.model, "gemini-env");
        assert.equal(requests.at(-1).generationConfig.thinkingConfig, undefined);
      }
    } finally {
      variables.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    }
  });
});

test("reset uses the effective environment model and only clears incompatible thinking", async () => {
  await fixture(async ({ directory, requests }) => {
    const saved = process.env.GEMINI_MODEL_SHORT;
    try {
      process.env.GEMINI_MODEL_SHORT = "gemini-4-carbon";
      const app = await load(directory);
      for (const [level, expected] of [["xhigh","default"], ["high","high"]]) {
        await app.command("web_search gemini-4-neon", "search-model");
        await app.command("web_search " + level);
        assert.equal((await app.execute("web_search")).details.thinkingLevel, level);
        await app.command("web_search default", "search-model");
        for (const instance of [app, await load(directory)]) {
          const result = await instance.execute("web_search");
          assert.equal(result.details.model, "gemini-4-carbon");
          assert.equal(result.details.thinkingLevel, expected);
          assert.equal(requests.at(-1).generationConfig.thinkingConfig?.thinkingLevel, expected === "default" ? undefined : "HIGH");
        }
      }
      await app.command("web_search xhigh");
      assert.equal(app.notifications.at(-1).level, "error");
    } finally {
      if (saved === undefined) delete process.env.GEMINI_MODEL_SHORT;
      else process.env.GEMINI_MODEL_SHORT = saved;
    }
  });
});

test("all tools accept each level, persist it, and send the exact Vertex field", async () => {
  await fixture(async ({ app, requests, configPath, original, directory }) => {
    for (const [tool, key] of [["web_search", "short"], ["web_research", "long"], ["web_fetch", "fetch"]]) {
      for (const level of ["minimal", "low", "medium", "high", "xhigh", "default"]) {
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
      assert.match(app.notifications.at(-1).message, /web_search: default, web_research: default, web_fetch: default/);
    }
    for (const args of ["web_search", "web_search turbo", "unknown low", "__proto__ low", "web_fetch low extra", "status high"]) {
      await app.command(args);
      assert.equal(app.notifications.at(-1).level, "error", args);
      assert.equal(readFileSync(configPath, "utf8"), before);
    }
    assert.equal((await app.execute("web_search")).details.thinkingLevel, "default");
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
      await assert.rejects(app.execute("web_search"), /Choose a search backend/);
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
        "Content-Type": "application/json", "X-Goog-Api-Key": "developer-key", "Accept-Encoding": "identity",
      });
      assert.equal(requests.at(-1).serviceTier, undefined);
      assert.equal(requests.at(-1).labels, undefined);
      await app.command("web_search gemini-2.5-flash", "search-model");
      const developerTool = await (await load(directory)).execute("web_search");
      assert.equal(developerTool.details.model, "gemini-2.5-flash");
      assert.equal(requests.at(-1).generationConfig.thinkingConfig, undefined);
      await app.command("web_fetch gemini-fetch", "search-model");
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

test("Claude and Gemini route independently; search queries containing URLs never enable fetch", async () => {
  await fixture(async ({ directory, configPath, original }) => {
    const claude = { short: { model: "claude-haiku-5-5", maxUses: 2 } };
    writeFileSync(configPath, JSON.stringify({ ...original, claude }));
    const app = await load(directory);
    const calls = new Map();
    const citation = { type: "web_search_result_location", url: "https://www.example.org/fact", title: "Test source" };
    const searched = { type: "web_search_tool_result", content: [{ type: "web_search_result", url: citation.url }] };
    const success = {
      stop_reason: "end_turn",
      content: [
        { type: "text", text: "Progress" }, searched,
        { type: "text", text: "Grounded fact.", citations: [citation, citation] },
      ],
      usage: { input_tokens: 31, output_tokens: 15, server_tool_use: { web_search_requests: 1 } },
    };
    let reply = success;
    globalThis.fetch = async (target, options) => {
      const url = new URL(target);
      assert.equal(options.headers.Authorization, "Bearer test-token");
      const body = JSON.parse(options.body);
      calls.set(url.pathname, body);
      if (url.pathname.endsWith(":rawPredict")) return Response.json(reply);
      return Response.json({ candidates: [{ content: { parts: [{ text: "Gemini answer" }] } }] });
    };
    const query = "Check a fact mentioning https://example.net/page";
    const [short, long, page] = await Promise.all([
      app.execute("web_search", undefined, query),
      app.execute("web_research", undefined, query),
      app.execute("web_fetch"),
    ]);
    const base = "/v1/projects/sample-project/locations/eu/publishers";
    const anthropic = calls.get(base + "/anthropic/models/claude-haiku-5-5:rawPredict");
    assert.deepEqual(anthropic.tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }]);
    assert.deepEqual(anthropic.messages, [{ role: "user", content: query }]);
    assert.deepEqual(calls.get(base + "/google/models/test-research:generateContent").tools, [{ google_search: {} }]);
    assert.deepEqual(calls.get(base + "/google/models/test-fetch:generateContent").tools, [{ url_context: {} }]);
    assert.deepEqual(short.structuredContent, {
      answer: "Grounded fact. [1]", sources: [{ index: 1, host: "example.org", title: "Test source", url: citation.url }],
      provider: "claude", model: "claude-haiku-5-5", truncated: false,
    });
    assert.equal(short.details.cost.searchRequests, 1);
    assert.equal(short.details.serviceTier, "standard");
    assert.equal(long.structuredContent.model, "test-research");
    assert.equal(page.structuredContent.provider, "gemini");

    for (const [failure, error] of [
      [{ ...success, stop_reason: "max_tokens" }, /max_tokens/],
      [{ ...success, content: [searched, { type: "text", text: "No citations" }] }, /no cited web answer/],
      [{ ...success, content: [{ ...searched, content: { error_code: "max_uses_exceeded" } }] }, /reached the search limit/],
    ]) {
      reply = failure;
      calls.clear();
      await assert.rejects(app.execute("web_search", undefined, query), error);
      assert.equal(calls.size, 1);
      assert.ok([...calls.keys()][0].endsWith(":rawPredict"));
    }

    calls.clear();
    writeFileSync(configPath, JSON.stringify({ ...original, claude, managedAuth: true }));
    await assert.rejects((await load(directory)).execute("web_search"), /Standalone authentication/);
    assert.equal(calls.size, 0);
  });
});

test("capability checks require consent, deduplicate models and verify grounding separately", async () => {
  await fixture(async ({directory, configPath}) => {
    rmSync(configPath);
    process.env.GEMINI_API_KEY = "primary";
    writeFileSync(join(directory, "gemini-search-timeout.key"), "paid");
    const app = await load(directory);
    for (const tool of ["web_search", "web_research", "web_fetch"]) await app.command(tool + " gemini-4-neon", "search-model");
    const requests = [];
    globalThis.fetch = async (_, options) => {
      requests.push(options.headers["X-Goog-Api-Key"]);
      const tool = JSON.parse(options.body).tools?.[0];
      if (tool?.google_search) return Response.json({error:{details:[{violations:[{quotaMetric:"google_search"}]}]}}, {status:429});
      return Response.json({candidates:[{content:{parts:[{text:"ok"}]}}]});
    };
    for (const allow of [false, true]) {
      const steps = ["Test capabilities", ...(allow ? ["Back"] : []), undefined];
      const titles = [];
      await app.command("", "search-setup", {hasUI:true, ui:{
        select:async(title,items) => { titles.push(title); const step = steps.shift(); return step && items.find(x => x.startsWith(step)); },
        confirm:async () => allow, notify: msg => assert.fail(msg),
      }});
      if (!allow) assert.equal(requests.length, 0);
      else {
        assert.match(titles[1], /Text: Verified/);
        assert.match(titles[1], /Google Search: Restricted.*grounding quota/);
        assert.match(titles[1], /URL Context: Unverified/);
        assert.deepEqual(requests, ["primary","primary","primary"]);
      }
    }
  });
});

test("empty or thought-only responses never produce a successful answer", async () => {
  await fixture(async ({app}) => {
    globalThis.fetch = async () => Response.json({candidates:[{finishReason:"SAFETY",content:{parts:[{thought:true,text:"private"}]}}]});
    for (const tool of ["web_search","web_research","web_fetch"]) {
      await assert.rejects(app.execute(tool), error => {
        assert.match(error.message, /no text.*SAFETY/);
        assert.doesNotMatch(error.message, /private/);
        return true;
      });
    }
  });
});

test("Developer paid key is only used once on timeout, never on quota, cancellation or success", async () => {
  await fixture(async ({ directory, configPath }) => {
    rmSync(configPath);
    process.env.GEMINI_API_KEY = "primary";
    writeFileSync(join(directory, "gemini-search-timeout.key"), "paid\n", { mode: 0o600 });
    const app = await load(directory);
    await app.command("web_search gemini-3.8-flash", "search-model");
    for (const scenario of [200, 408, 504, 429, "timeout", "paid failure", "cancel"]) {
      const keys = [];
      globalThis.fetch = async (_, options) => {
        keys.push(options.headers["X-Goog-Api-Key"]);
        if (keys.length === 1) {
          if (scenario === "timeout") throw new DOMException("deadline", "TimeoutError");
          if (scenario === "cancel") { controller.abort(); throw new DOMException("deadline", "TimeoutError"); }
          if (scenario !== 200) return new Response(null, {status: scenario === "paid failure" ? 504 : scenario, headers: {"retry-after":"0"}});
        }
        if (scenario === "paid failure") throw new Error("offline");
        if (scenario === 429) return new Response(null, {status: 429, headers: {"retry-after":"0"}});
        return Response.json({ candidates: [{content: {parts: [{text: "Answer"}]}}] });
      };
      const controller = new AbortController();
      const result = await app.execute("web_search", controller.signal).catch(() => undefined);
      if (scenario === 200) assert.equal(result.details.paidFallback, false);
      if (scenario === 429) assert.deepEqual(keys, ["primary"]);
      else if (scenario === 200 || scenario === "cancel") assert.deepEqual(keys, ["primary"]);
      else {
        assert.deepEqual(keys, ["primary", "paid"]);
        if (scenario !== "paid failure") {
          assert.match(result.content[0].text, /paid timeout fallback/);
          assert.equal(result.details.paidFallback, true);
        }
      }
    }
  });
});

test("paid fallback shows per-tool deadlines and never opens a connection on setup entry", async t => {
  await fixture(async ({directory, configPath, network}) => {
    rmSync(configPath);
    process.env.GEMINI_API_KEY = "primary";
    writeFileSync(join(directory, "gemini-search-timeout.key"), "paid");
    const app = await load(directory);
    const tools = ["web_search", "web_research", "web_fetch"];
    for (const tool of tools) await app.command(tool + " gemini-4-neon", "search-model");
    await app.command("", "search-setup", {hasUI:true, ui:{select:async (_, options) => {
      assert.match(options.join(" "), /Paid fallback +Search 30s · Research 120s · Fetch 60s/);
      assert.doesNotMatch(options.join(" "), /primary|paid$/);
    }}});
    assert.equal(network.length, 0);
    const deadlines = t.mock.method(AbortSignal, "timeout");
    for (const tool of tools) await app.execute(tool);
    assert.deepEqual(deadlines.mock.calls.map(c => c.arguments[0]).filter(ms => ms >= 30000), [30000,120000,60000]);
    const old = process.env.GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS;
    try {
      process.env.GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS = "150";
      await app.execute("web_research");
      assert.equal(deadlines.mock.calls.at(-1).arguments[0], 150000);
      process.env.GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS = "0";
      await assert.rejects(app.execute("web_research"), /between 1 and 260/);
    } finally {
      if (old === undefined) delete process.env.GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS;
      else process.env.GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS = old;
    }
  });
});

test("cancelling TUI catalog discovery aborts transport without editing settings", async () => {
  await fixture(async ({app, configPath, original}) => {
    let signal, loader;
    globalThis.fetch = (_, opts) => new Promise((_, reject) => {
      signal = opts.signal;
      signal.addEventListener("abort", () => reject(signal.reason));
      loader.cancel();
    });
    let screens = 0;
    await app.command("", "search-setup", {hasUI:true, mode:"tui", ui:{
      select: async (title, items) => {
        if (title === "Search provider") return items.find(item => item.startsWith("Gemini"));
        assert.match(title, /Web Search Settings/);
        if (++screens === 1) return items.find(item => item.startsWith("Web Search"));
      },
      custom: build => new Promise(resolve => { loader = build({}, {}, {}, resolve); }),
      notify: msg => assert.fail(msg),
    }});
    assert.equal(screens, 2);
    assert.ok(signal.aborted);
    assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), original);
  });
});

test("Developer catalog works when a cache strips Content-Encoding from gzip responses", async () => {
  await fixture(async ({directory}) => {
    process.env.GEMINI_API_KEY = "test-key";
    const {listDeveloperModels} = await import("../extensions/gemini-developer.ts");
    const page = JSON.stringify({models:[{name:"models/gemini-4-neon",supportedGenerationMethods:["generateContent"]}]});
    globalThis.fetch = async (_, options) => new Response(
      new Headers(options.headers).get("accept-encoding") === "identity" ? page : gzipSync(page)
    );
    assert.deepEqual(await listDeveloperModels(directory), ["gemini-4-neon"]);
  });
});

test("Developer setup displays a paginated catalog, keeps manual entry, and writes nothing when cancelled", async () => {
  await fixture(async ({ directory, configPath }) => {
    const originalFetch = globalThis.fetch;
    rmSync(configPath);
    process.env.GEMINI_API_KEY = "developer-key";
    const app = await load(directory);
    await app.command("status", "search-backend");
    assert.match(app.notifications.at(-1).message, /Developer API/);
    const calls = [];
    const developerPath = join(directory, "gemini-search.json");
    const selectionPath = join(directory, "web-search-research.json");
    globalThis.fetch = async (url, options) => {
      calls.push(url.searchParams.get("pageToken"));
      assert.deepEqual(options.headers, { "X-Goog-Api-Key": "developer-key", "Accept-Encoding": "identity" });
      const model = (id, method = "generateContent") => ({ name: `models/${id}`, supportedGenerationMethods: [method] });
      if (url.searchParams.has("pageToken")) {
        return Response.json({models: [model("gemini-2.5-flash-lite"), model("gemini-2.5-pro"), model("gemini-4-neon"), {...model("gemini-5-old"), launchStage:"DEPRECATED"}, model("gemini-transcribe-1"), model("gemini-nano-banana-3"), model("gemini-image-generation")]});
      }
      return Response.json({models: [model("gemini-2.5-flash"), model("gemini-3.5-flash-lite"), model("gemini-embedding", "embedContent")], nextPageToken: "second"});
    };
    try {
      const prompts = [];
      let choices = ["Web Search", "gemini-3.5-flash-lite", undefined, undefined];
      const ctx = {hasUI: true, ui: {
        select: async (title, items) => {
          prompts.push({ title, items });
          const choice = choices.shift();
          if (choice === undefined) return;
          const item = items.find(option => option === choice || option.startsWith(choice + " "));
          assert.ok(item, `${choice} missing from ${items}`);
          return item;
        },
        input: async () => { throw new Error("catalog selection should not prompt for text"); },
        notify: (message, level) => { assert.notEqual(level, "error", message); },
      }};
      await app.command("", "setup-search", ctx);
      assert.deepEqual(calls, [null, "second"]);
      assert.deepEqual(prompts[1].items, ["gemini-4-neon", "gemini-3.5-flash-lite", "Enter a model ID manually…"]);
      assert.throws(() => readFileSync(developerPath), {code: "ENOENT"});
      assert.throws(() => readFileSync(selectionPath), {code: "ENOENT"});
      assert.match(prompts[0].items.join("\n"), /API Key +Configured/);
      assert.doesNotMatch(prompts[0].items.join("\n"), /Project|Location|developer-key/);
      choices = ["Test connection", "Back to settings", "Web Search", "gemini-3.5-flash-lite", "default", undefined];
      await app.command("", "search-setup", ctx);
      assert.ok(prompts.some(p => p.title.includes("Gemini Developer API: Catalog reachable")));
      assert.equal(JSON.parse(readFileSync(developerPath, "utf8")).web_search.model, "gemini-3.5-flash-lite");
      assert.deepEqual(JSON.parse(readFileSync(selectionPath, "utf8")), { backend: "developer" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("legacy models stay saved until explicit bulk selection; cancel and reset are safe", async () => {
  await fixture(async ({ directory, configPath }) => {
    rmSync(configPath);
    process.env.GEMINI_API_KEY = "developer-key";
    const path = join(directory, "gemini-search.json");
    const previous = {
      web_search: { model: "gemini-2.5-flash-lite", thinking: "default" },
      web_research: { model: "gemini-2.5-flash" },
      web_fetch: { model: "gemini-3.5-flash-lite", thinking: "low" },
    };
    writeFileSync(path, JSON.stringify(previous));
    const app = await load(directory);
    globalThis.fetch = async () => Response.json({models: [
      {name: "models/gemini-future", supportedGenerationMethods: ["generateContent"]},
    ]});
    for (const steps of [["Done"], ["Use one Gemini model", undefined, undefined], ["Use one Gemini model", "gemini-future", undefined]]) {
      let first = true;
      await app.command("", "search-setup", { hasUI: true, ui: {
        select: async (_, options) => {
          if (first) assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), previous);
          if (first) assert.match(options.join("\n"), /gemini-2.5-flash-lite.*replace model/);
          first = false;
          const step = steps.shift();
          return step && options.find(option => option.startsWith(step));
        },
        notify: (message, level) => assert.notEqual(level, "error", message),
      }});
      assert.equal(steps.length, 0);
    }
    const saved = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(Object.values(saved).map(x => x.model), Array(3).fill("gemini-future"));
    assert.equal(saved.web_fetch.thinking, "low");
    globalThis.fetch = async () => new Response("raw response should not appear", {status: 404});
    await assert.rejects(app.execute("web_search"), error => {
      assert.match(error.message, /404.*gemini-future.*\/search-setup/);
      assert.doesNotMatch(error.message, /raw response/);
      return true;
    });
    await app.command("web_search default", "search-model");
    await assert.rejects((await load(directory)).execute("web_search"), /not configured/);
  });
});

test("switching to the Developer API clears prior Cloud failures and never sends Cloud credentials", async () => {
  await fixture(async ({directory}) => {
    process.env.GEMINI_API_KEY = "test-key";
    writeFileSync(join(directory, "web-search-research.json"), JSON.stringify({backend:"vertex"}));
    const app = await load(directory);
    const titles = [];
    const steps = ["Test connection", "Back to settings", "Backend", "Gemini Developer API", "Test connection", "Back to settings", undefined];
    globalThis.fetch = async (url, opts) => {
      if (url.hostname !== "generativelanguage.googleapis.com") throw new Error("Cloud failure");
      assert.deepEqual(opts.headers, {"X-Goog-Api-Key": "test-key", "Accept-Encoding": "identity"});
      return Response.json({models: []});
    };
    await app.command("", "search-setup", {hasUI:true, ui:{
      select: async (title, items) => {
        titles.push(title);
        const step = steps.shift();
        return step && items.find(item => item.startsWith(step));
      },
      notify: msg => assert.fail(msg),
    }});
    assert.doesNotMatch(titles[0], /Cloud failure/);
    assert.match(titles[1], /Connection failed.*Google Cloud.*\n\nCloud failure/);
    assert.doesNotMatch(titles.slice(2).join(" "), /Cloud failure/);
    assert.match(titles.at(-2), /Gemini Developer API: Catalog reachable/);
    assert.match(titles.at(-2), /Web Search +Not configured/);
    assert.match(titles.at(-1), /Web Search Settings/);
  });
});

test("managed Cloud authentication is opt-in, pins the target and never falls back to standalone", async () => {
  await fixture(async ({directory, configPath, original, network}) => {
    const calls = [];
    let connection = {
      project: "managed-project", location: "global", authMode: "adc",
      async request(url, init) {
        calls.push(url);
        assert.equal(init.headers.Authorization, undefined);
        assert.equal(init.redirect, "error");
        if (url.endsWith(":generateContent")) return Response.json({candidates:[{content:{parts:[{text:"ok"}]}}]});
        return Response.json({publisherModels: []});
      },
    };
    const app = await load(directory, () => connection);
    for (const approve of [false, true]) {
      const steps = ["Authentication", approve ? "Use /gcp-setup · managed-project/global" : undefined, undefined];
      await app.command("", "search-setup", {hasUI:true, ui:{
        select: async (_, choices) => {
          const step = steps.shift();
          if (!step) return;
          const choice = choices.find(item => item.startsWith(step));
          assert.ok(choice);
          return choice;
        },
        notify: (message, level) => assert.notEqual(level, "error", message),
      }});
      assert.equal(steps.length, 0);
      if (!approve) assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), original);
    }
    assert.equal(calls.filter(url => url.endsWith(":countTokens")).length, 3);
    const reloaded = await load(directory, () => connection);
    assert.equal((await reloaded.execute("web_search")).details.region, "global");
    assert.ok(calls.at(-1).includes("/projects/managed-project/locations/global/"));
    const before = network.length;
    connection = {...connection, location:"eu"};
    await assert.rejects(reloaded.execute("web_search"), /approve the change/);
    connection = undefined;
    await assert.rejects(reloaded.execute("web_search"), /pi install npm:/);
    assert.equal(network.length, before);
  });
});

test("missing gcloud explains PATH and restart, not an expired login", async () => {
  await fixture(async ({app, directory}) => {
    const old = process.env.PATH;
    try {
      process.env.PATH = directory;
      delete process.env.VERTEX_ACCESS_TOKEN;
      await assert.rejects(app.execute("web_search"), /gcloud not found.*PATH.*gcloud --version.*restart Pi/);
    } finally { process.env.PATH = old; }
  });
});

test("Vertex setup rechecks all tools in the draft region and fails closed on an unavailable model", async () => {
  await fixture(async ({app, configPath, original}) => {
    const hosts = [];
    const errors = [];
    const steps = ["Location", "Test connection", "Back to settings", "Done"];
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      assert.equal(options.redirect, "error");
      hosts.push(url.host);
      if (url.pathname.endsWith(":countTokens")) {
        assert.match(url.pathname, /\/locations\/us\//);
        return new Response("not available", {status:404});
      }
      return Response.json({publisherModels: [{name:"publishers/google/models/gemini-new-flash"}]});
    };
    await app.command("", "search-setup", {hasUI:true, ui:{
      select: async (_, choices) => {
        const step = steps.shift();
        if (step === "Done") assert.match(choices.join("\n"), /not listed in eu/);
        return step && choices.find(c => c.startsWith(step));
      },
      input: async () => "us",
      notify: (message, level) => { if (level === "error") errors.push(message); },
    }});
    assert.deepEqual(hosts, ["aiplatform.us.rep.googleapis.com", "aiplatform.eu.rep.googleapis.com"]);
    assert.match(errors[0], /not available in us/);
    assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), original);
  });
});

test("failed persistence does not change the active thinking level", async () => {
  await fixture(async ({ app, configPath }) => {
    rmSync(configPath);
    mkdirSync(configPath);
    await app.command("web_search low");
    assert.equal(app.notifications.at(-1).level, "error");
    assert.match(app.notifications.at(-1).message, /not saved/);
    assert.equal((await app.execute("web_search")).details.thinkingLevel, "default");
  });
});
