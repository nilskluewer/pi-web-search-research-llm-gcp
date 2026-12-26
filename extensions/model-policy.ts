// Shared picker policy. Never use the legacy cutoff to revoke an existing selection.
export type ModelLifecycle = { launchStage?: string; deprecated?: boolean; description?: string };

export function isRetired(model: ModelLifecycle): boolean {
  return model.deprecated === true || /^(DEPRECATED|RETIRED|DISCONTINUED)$/i.test(model.launchStage ?? "") ||
    /\b(deprecated|retired|discontinued)\b/i.test(model.description ?? "");
}

export function isLegacy(id: string): boolean {
  return /^gemini-[12](?:\.|-|$)/.test(id);
}

// Google does not consistently return release dates. Compare numeric versions within
// named families too (Decision, Nano Banana, Omni). Prefer later catalog entries on ties.
export function newestFirst<T>(items: Iterable<T>, idOf: (item: T) => string): T[] {
  return Array.from(items, item => {
    const id = idOf(item);
    const version = id.match(/^gemini-(?:[a-z]+-)*(\d+)(?:\.(\d+))?(?:-|$)/);
    const alias = /-latest$/.test(id);
    return { item, major: Number(version?.[1] ?? -1), minor: Number(version?.[2] ?? 0),
      tier: alias ? 2 : /-(preview|exp|experimental)(-|$)/.test(id) ? 1 : 0 };
  }).reverse().sort((a, b) => a.tier - b.tier || b.major - a.major || b.minor - a.minor)
    .map(entry => entry.item);
}
