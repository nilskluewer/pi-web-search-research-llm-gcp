import { isRetired, type ModelLifecycle } from "./model-policy.ts";
import { orderedModels } from "./search-order.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export const developerEndpoint = (model: string) => `${MODELS_URL}/${encodeURIComponent(model)}:generateContent`;

export function resolveDeveloperKey(agentDir: string): string {
  const fromEnv = process.env.GEMINI_API_KEY?.trim();
  if (fromEnv) return fromEnv;

  try {
    const auth = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
    const key = auth?.gemini?.key;
    if (typeof key === "string" && key.trim()) return key.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("Could not read Pi's auth.json. Fix it or set GEMINI_API_KEY.");
    }
  }
  throw new Error("Gemini API key not found. Set GEMINI_API_KEY or add a gemini key to Pi's auth.json.");
}

export async function listDeveloperModels(agentDir: string, cancel?: AbortSignal): Promise<string[]> {
  // Some caches return gzip bytes without a Content-Encoding header.
  const headers = { "X-Goog-Api-Key": resolveDeveloperKey(agentDir), "Accept-Encoding": "identity" };
  const deadline = AbortSignal.timeout(10_000);
  const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
  const names = new Set<string>();
  let pageToken: string | undefined;
  do {
    const url = new URL(MODELS_URL);
    url.searchParams.set("pageSize", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetch(url, { headers, signal, redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error(`Gemini Developer API model list failed (${response.status}).`);
    const page = await response.json() as {
      models?: Array<ModelLifecycle & { name?: string; supportedGenerationMethods?: string[] }>;
      nextPageToken?: string;
    };
    for (const entry of page.models ?? []) {
      const name = entry.name?.replace(/^models\//, "");
      // The catalog does not report entitlement, cost, or grounding capability.
      if (!isRetired(entry) && name && /^gemini-[a-z0-9][a-z0-9.-]*$/.test(name) &&
          entry.supportedGenerationMethods?.includes("generateContent") &&
          !/-(?:audio|computer-use|embedding|image|live|robotics|tts)(?:-|$)/.test(name)) {
        names.add(name);
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return orderedModels(names);
}
