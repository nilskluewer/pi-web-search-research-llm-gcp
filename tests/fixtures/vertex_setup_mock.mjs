// Load before the package in setup RPC tests. No external requests or model calls.
export default function () {
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (!url.hostname.endsWith("googleapis.com")) {
      throw new Error(`Unexpected network request in setup test: ${url}`);
    }
    if (url.pathname === "/v1beta1/publishers/google/models") {
      return Response.json({ publisherModels: [
        { name: "publishers/google/models/gemini-3.8-flash" },
        { name: "publishers/google/models/gemini-4-neon" },
      ] });
    }
    if (url.pathname === "/v1beta1/publishers/anthropic/models") {
      return Response.json({ publisherModels: [
        { name: "publishers/anthropic/models/claude-haiku-5-5" },
        { name: "publishers/anthropic/models/claude-opus-5-6" },
      ] });
    }
    if (url.pathname.endsWith(":countTokens")) return Response.json({ totalTokens: 1 });
    throw new Error(`Unexpected Vertex operation in setup test: ${url}`);
  };
}
