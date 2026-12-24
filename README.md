# pi-web-search-research-llm-gcp

[![npm version](https://img.shields.io/npm/v/pi-web-search-research-llm-gcp?style=for-the-badge)](https://www.npmjs.com/package/pi-web-search-research-llm-gcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

Web search, research, and direct URL fetching for the [Pi coding agent](https://pi.dev/). Choose the Gemini Developer API or Google Cloud Vertex AI. The two backends share the same tools but use separate credentials and settings. The extension never falls back from one backend to the other.

## Setup

Install with `pi install npm:pi-web-search-research-llm-gcp`, then run `/setup-search` in Pi. Despite the historical name, the package supports both the Gemini Developer API and Vertex AI.

**Gemini Developer API:** Create a key in [Google AI Studio](https://aistudio.google.com/api-keys). Set `GEMINI_API_KEY` before starting Pi, or use Pi's Gemini key entry (`gemini.key` in the agent directory's `auth.json`). The environment variable takes precedence. Select **Gemini Developer API** in setup. No `gcloud` needed.

**For Free Tier:** Create or select a project that [AI Studio marks Free Tier](https://aistudio.google.com/projects), and create the key in that project. A second key on a paid project is still paid. Check [Gemini pricing](https://aistudio.google.com/docs/pricing) for your model **and** Google Search grounding or URL Context. The model picker shows the API catalog, not your project's entitlements. Developer API requests use Standard only; **Standard does not mean free**. Defaults are Gemini 2.5 Flash-Lite for search and fetch and Gemini 2.5 Flash for research, with model-default thinking. Check current availability and pricing before relying on any model for free usage.

**Google Cloud / Vertex AI:** Enable Vertex AI in the Google Cloud project, authenticate with `gcloud auth login`, and select **Google Cloud / Vertex AI** in setup. Enter your project ID and region (default: `eu`). See [Vertex AI authentication](#vertex-ai-authentication) for access tokens and service accounts.

## Commands

Enter these slash commands in Pi, not in your shell:

| Command | Action | Saved across sessions? |
| --- | --- | --- |
| `/setup-search` | Select a backend and choose each tool's model and thinking level. Interactive only. | Yes |
| `/search-backend [developer\|vertex\|status]` | Show or explicitly switch the active backend. | Yes |
| `/search-model [status]` / `/search-model <tool> <model\|default>` | Show or set models for the active backend. | Yes |
| `/search-thinking [status]` / `/search-thinking <tool> <level>` | Show or set thinking for the active backend. | Yes |
| `/search-pricing [flex\|standard\|status]` | Vertex only: prefer Flex with Standard fallback, force Standard, or show the current preference. Developer API always uses Standard. | No |

### Setup flow

`/setup-search` starts with a backend selector. Vertex AI also asks for the project and region; leave either blank to keep its current value. Then pick a model and thinking level for `web_search`, `web_research`, and `web_fetch`. The model picker includes the live catalog, **Keep …**, and a manual entry option. Vertex checks newly selected models with `countTokens`; neither backend runs a test generation during setup.

Cancel at any prompt to keep the current configuration. After completing setup, changes take effect without a restart.

## Tools

These are tools the agent calls, not slash commands. Ask Pi to search, research, or read a URL; the agent chooses the tool.

Registers three tools the model can call:

- **`web_search`** — quick fact-check / verification. Returns a concise synthesized answer + source URLs.
- **`web_research`** — in-depth research on complex topics. Returns a structured answer with documentation details, code snippets, and source URLs.
- **`web_fetch`** — reads one public webpage through Gemini `url_context` and extracts its substantive content into Markdown.

The search and research tools:

- Ground answers with Google Search.
- Can read specific URLs passed in the query via Gemini `url_context`.
- Use a separate, adjustable thinking level for each tool.
- Resolve Gemini `vertexaisearch.cloud.google.com` redirect links to clean destination URLs.
- Render source URLs as OSC-8 terminal hyperlinks in the Pi TUI when supported by your terminal.
- Show the active backend and service tier in Pi. Vertex shows an estimated cost when rates are known. Developer API shows usage metadata, but not a cost estimate or billing status.

`web_fetch` uses URL Context only, without Google Search. It asks Gemini to:

```text
Extract all information from this webpage into Markdown.
```

The result is model-generated Markdown, not a byte-for-byte copy of the original webpage. Supply an absolute public HTTP(S) URL of at most 2048 characters. URLs with embedded credentials, localhost URLs, and private or reserved IP addresses are rejected. This tool does not use your browser login to read private pages.

## Preview

![Available web search, fetch, and research tools](https://raw.githubusercontent.com/nilskluewer/pi-web-search-research-llm-gcp/main/assets/screenshots/web-search-tools.png)

![Web search result with sources and cost summary](https://raw.githubusercontent.com/nilskluewer/pi-web-search-research-llm-gcp/main/assets/screenshots/web-search-result.png)

![Web research result with structured analysis and sources](https://raw.githubusercontent.com/nilskluewer/pi-web-search-research-llm-gcp/main/assets/screenshots/web-research-result.png)

## Configuration

Pi stores the selected backend in `web-search-research.json` in its agent directory. Existing `gemini-search.json` (Developer API) and `vertex-gemini-search.json` (Vertex AI) settings are reused, not overwritten by installation. If only one previous configuration is present it is used; if both are present and no backend has been selected, run `/setup-search` or `/search-backend` to choose one explicitly.

Saved Vertex project, region, and model values take precedence over these environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `VERTEX_PROJECT_ID` | Google Cloud project with Vertex AI enabled. | Required unless saved by setup |
| `VERTEX_REGION` | Vertex AI location. | `eu` |
| `GEMINI_MODEL_SHORT` | Model for `web_search`. | `gemini-3.8-flash` |
| `GEMINI_MODEL_LONG` | Model for `web_research`. | `gemini-4-argon` |
| `GEMINI_MODEL_FETCH` | Model for `web_fetch`. | `gemini-3.5-flash-lite` |
| `VERTEX_ACCESS_TOKEN` | Explicit access token; overrides gcloud authentication. | Unset |
| `VERTEX_IMPERSONATE_SERVICE_ACCOUNT` | Service account email for gcloud token impersonation. | Unset |

### Thinking levels

Use `/setup-search` to choose a model and thinking level independently for all three tools. You can also use these shortcuts:

```text
/search-thinking web_search medium
/search-thinking web_research medium
/search-thinking web_fetch low
/search-thinking status
```

Accepted levels: `minimal`, `low`, `medium`, `high`, and `default`. `default` omits `thinkingConfig` and lets the model choose; it does **not** disable thinking. Gemini 2.5 models use `default` here because they do not accept `thinkingLevel`.

Vertex AI defaults:

| Tool | Model | Thinking |
| --- | --- | --- |
| `web_search` | `gemini-3.8-flash` | `medium` |
| `web_research` | `gemini-4-argon` | `medium` |
| `web_fetch` | `gemini-3.5-flash-lite` | `low` |

Changes apply to the next tool call without a restart. Each result includes its configured `thinkingLevel`. Supported levels depend on the model; use `default` if the backend rejects the override. Lower thinking may reduce latency, but does not limit web search or page retrieval time.

### Vertex AI authentication

Authentication follows this order:

1. If `VERTEX_ACCESS_TOKEN` is set, use that token. This bypasses gcloud and the service-account environment variable.
2. Otherwise, run `gcloud auth print-access-token`. If `VERTEX_IMPERSONATE_SERVICE_ACCOUNT` is set, add `--impersonate-service-account` to that command.

**Normal user account (including an admin account):**

```bash
unset VERTEX_ACCESS_TOKEN VERTEX_IMPERSONATE_SERVICE_ACCOUNT
gcloud auth login
```

The extension uses the active gcloud account. If you previously configured gcloud's `auth/impersonate_service_account` property, unset it with `gcloud config unset auth/impersonate_service_account` to use the user directly. The user needs access to Vertex AI and permission to consume services on the selected project. An admin title alone does not establish access to that project.

**Service-account impersonation:**

```bash
unset VERTEX_ACCESS_TOKEN
gcloud auth login
export VERTEX_IMPERSONATE_SERVICE_ACCOUNT="your-service-account@your-project.iam.gserviceaccount.com"
```

Your logged-in user needs `roles/iam.serviceAccountTokenCreator` on the service account. The service account itself needs Vertex AI access and `serviceusage.services.use` on the selected project; your user's admin permissions do not carry over to the service account. Common predefined roles are `roles/aiplatform.user` and `roles/serviceusage.serviceUsageConsumer`. The IAM Service Account Credentials API must be enabled for impersonation.

Both paths require Vertex AI to be enabled, billing to be configured, and the selected models to be available in your project and region. Organization restrictions can still block access. This extension uses gcloud CLI credentials, not `gcloud auth application-default login`.

Set or unset environment variables before starting Pi. A running Pi process does not inherit later changes from your shell.

## Vertex AI cost estimate configuration

Vertex AI results include a compact estimated cost summary, for example:

```text
◆ Gemini Search [gemini-3.5-flash-lite, Vertex AI eu, €0.0131/$0.0141, 2 sources, standard pricing]
```

Defaults:

- `GEMINI_SEARCH_GROUNDING_USD_PER_1000=14`
- `USD_TO_EUR=0.93`
- `VERTEX_FLEX_TOKEN_DISCOUNT=0.5`

The estimate uses response token counts from Vertex AI and approximate list token rates. For Gemini 3.7 Flash, the estimate uses the introductory rate of $0.75 per 1M input tokens and $3.75 per 1M output tokens through December 31, 2026. Regional endpoint pricing may differ. URL Context results report token costs, but the estimate does not add a Google Search grounding charge because `web_fetch` does not use Google Search.
Flex is preferred by default via the Vertex AI Flex PayGo headers.
If the project or region does not support Flex, the extension falls back to the standard tier and reports `standard pricing` in that result.

The pricing preference applies to all three tools. Each Pi session starts with `flex`. Use `/search-pricing standard` to bypass Flex, or `/search-pricing flex` to try Flex again after a fallback. These changes do not persist across sessions.

## Migrate from a previous package

If you already use `pi-web-search-research-llm-gcp`, run `pi update --extensions` to upgrade in place. If you use `pi-gemini-search` or `@nilskluewer/pi-vertex-gemini-search`, remove the old package first so both extensions do not register the same tools and commands.

```bash
# Run only the remove command(s) for packages you installed:
pi remove npm:pi-gemini-search
pi remove npm:@nilskluewer/pi-vertex-gemini-search
pi install npm:pi-web-search-research-llm-gcp
```

Run `/reload` in Pi, then `/search-backend` to confirm which backend is active. The unified package reuses both previous settings files. Run `/setup-search` if you want to change providers or models.

## License

MIT
