// Publisher catalogs do not consistently expose release dates. Claude uses both
// family-first and version-first IDs, with optional snapshot dates.
function version(id: string) {
  const date = /[-@](\d{8})$/.exec(id);
  const base = date ? id.slice(0, date.index) : id;
  const match = base.startsWith("claude-")
    ? /^claude-(?:[a-z]+-)?(\d+)(?:[.-](\d+))?/.exec(base)
    : /^gemini-(?:[a-z]+-)*(\d+)(?:\.(\d+))?(?:-|$)/.exec(base);
  return { id, major: Number(match?.[1] ?? -1), minor: Number(match?.[2] ?? 0), date: Number(date?.[1] ?? 0) };
}

export function orderedModels(names: Iterable<string>): string[] {
  return Array.from(names, version)
    .sort((a, b) => b.major - a.major || b.minor - a.minor || b.date - a.date || a.id.localeCompare(b.id, "en"))
    .map(({ id }) => id);
}
