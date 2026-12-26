# Gemini Web Search & Research for Pi

[![npm version](https://img.shields.io/npm/v/pi-web-search-research-llm-gcp?style=for-the-badge)](https://www.npmjs.com/package/pi-web-search-research-llm-gcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

Web search, research, and direct URL fetching for the [Pi coding agent](https://pi.dev/). Choose the Gemini Developer API or Google Cloud Vertex AI. The two backends share the same tools but use separate credentials and settings. The extension never falls back from one backend to the other.

## Setup

Install with `pi install npm:pi-web-search-research-llm-gcp`, then run `/search-setup` in Pi. Despite the historical name, the package supports both the Gemini Developer API and Vertex AI. It is independent of `@nilskluewer/pi-gcp-agent-platform` and `@nilskluewer/pi-gemini-developer-api`. You do not need either model package to search.

**Gemini Developer API:** Create a key in [Google AI Studio](https://aistudio.google.com/api-keys). Set `GEMINI_API_KEY` before starting Pi, or use Pi's Gemini key entry (`gemini.key` in the agent directory's `auth.json`). The environment variable takes precedence. Select **Gemini Developer API** in setup. No `gcloud` needed.

**For Free Tier:** Create or select a project that [AI Studio marks Free Tier](https://aistudio.google.com/projects), and create the key in that project. A second key on a paid project is still paid. Check [Gemini pricing](https://aistudio.google.com/docs/pricing) for your model **and** Google Search grounding or URL Context. The model picker shows the API catalog, not your project's entitlements. Developer API requests use Standard only; **Standard does not mean free**. Text inference and Search grounding may have different eligibility. `web_fetch` uses URL Context, not Search. Setup excludes Gemini 1.x and 2.x, known specialized models and entries explicitly marked retired from new choices; existing saved values stay in place. Check current availability and pricing before relying on any model for free usage.

**Optional paid timeout fallback (Developer API only):** Store a separate raw key in `gemini-search-timeout.key` in Pi's agent directory, readable only by you (`chmod 600`). With a distinct fallback key, each primary attempt gets 30 seconds for search, 120 seconds for research and 60 seconds for fetch. Override these with `GEMINI_WEB_SEARCH_TIMEOUT_SECONDS`, `GEMINI_WEB_RESEARCH_TIMEOUT_SECONDS` and `GEMINI_WEB_FETCH_TIMEOUT_SECONDS`. Use whole seconds between 1 and the normal timeout for that tool, respectively 60, 260 and 180. Setup shows the active deadlines. On timeout or HTTP 408/504, the extension sends the same request once to the fallback project, which can incur charges. Results label this as a paid timeout fallback and set `details.paidFallback` to `true`. A client timeout does not guarantee that Google stopped the original request. Cancellation, quota errors (429), and other errors do not trigger it. Delete the file to disable fallback. This does not affect other extensions.

**Google Cloud / Vertex AI:** Select **Google Cloud** in setup. Choose **Authentication → Use /gcp-setup** to reuse a managed connection, or use standalone credentials and enter your project ID and region (default: `eu`). See [Vertex AI authentication](#vertex-ai-authentication) for access tokens and service accounts.

## Commands

Enter these slash commands in Pi, not in your shell:

| Command | Action | Saved across sessions? |
| --- | --- | --- |
| `/search-setup` or `/setup-search` | Open Web Search Settings, edit a tool or test the connection. Interactive only. | Yes |
| `/search-backend [developer\|vertex\|status]` | Show or explicitly switch the active backend. | Yes |
| `/search-model [status]` / `/search-model <tool> <model\|default>` | Show or set models for the active backend. | Yes |
| `/search-thinking [status]` / `/search-thinking <tool> <level>` | Show or set thinking for the active backend. | Yes |
| `/search-pricing [flex\|standard\|status]` | Vertex only: prefer Flex with Standard fallback, force Standard, or show the current preference. Developer API always uses Standard. | No |

### Setup flow

**Upgrade from 0.x:** Neither backend supplies a model automatically. Saved model IDs (including Gemini 2.5), explicit thinking levels and Google Cloud environment settings remain in effect. If a tool relied on an implicit model, it now prompts you to run `/search-setup` before making any request.

1. Choose a backend. Google Cloud also requires a project and location; the Developer API only needs an API key.
2. Select **Use one model for all tools** to set all three model IDs, or choose individual tools to configure only the ones you need. The bulk action keeps per-tool thinking levels unless the new model does not support a level. In that case the tool uses `default`.
3. Each completed selection saves immediately. Esc cancels an unfinished field. Esc or **Done** closes the overview without undoing completed changes.

The picker ranks stable numbered models by descending version, then previews and rolling aliases. Google does not consistently publish release dates in its catalogs. Connection results belong to the selected backend and clear when you switch targets.

**Test capabilities** asks before sending fixed prompts. It tests text and the selected tools once per distinct model at standard pricing. The test never uses the fallback key. A search needs grounding metadata and a fetch needs a successful URL retrieval to count as verified. A missing result is not proof of a quota restriction. Developer API requests stop on HTTP 429. Check [AI Studio limits](https://aistudio.google.com/rate-limit) and [grounding pricing](https://aistudio.google.com/docs/pricing). Free text generation does not imply free Google Search access.

Setup opens without a network request. Choosing a model or testing the connection checks saved models against the live catalog. Press Esc to cancel discovery in the terminal. **Not listed** is a warning, not an automatic replacement. Select the affected tool to choose another model. **Test connection** refreshes the catalog without generating content. A separate results screen shows the backend, connection status and catalog listing for each tool. Press Enter or Esc to return without saving. A listing does not guarantee quota, billing eligibility, grounding or thinking-level support. Google Cloud checks edited models with `countTokens` before saving, or all configured models when changing project, region or switching to Google Cloud in setup. No automatic switch to `global`.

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

Pi stores the selected backend in `web-search-research.json` in its agent directory. Existing `gemini-search.json` (Developer API) and `vertex-gemini-search.json` (Vertex AI) settings are reused, not overwritten by installation. A saved backend takes precedence. A Gemini key alone selects Developer API; a Vertex project alone selects Vertex. If both backends are detected without a saved selection, run `/setup-search` or `/search-backend` to choose one explicitly.

Saved Vertex project, region, and model values take precedence over these environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `VERTEX_PROJECT_ID` | Google Cloud project with Vertex AI enabled. | Required unless saved by setup |
| `VERTEX_REGION` | Vertex AI location. | `eu` |
| `GEMINI_MODEL_SHORT` | Model for `web_search`. | None |
| `GEMINI_MODEL_LONG` | Model for `web_research`. | None |
| `GEMINI_MODEL_FETCH` | Model for `web_fetch`. | None |
| `VERTEX_ACCESS_TOKEN` | Explicit access token; overrides gcloud authentication. | Unset |
| `VERTEX_IMPERSONATE_SERVICE_ACCOUNT` | Service account email for gcloud token impersonation. | Unset |

### Thinking levels

Use `/setup-search` to choose a model and thinking level independently for all three tools. You can also use these shortcuts:

```text
/search-thinking web_search medium
/search-thinking web_research xhigh
/search-thinking web_fetch minimal
/search-thinking status
```

Accepted levels: `minimal`, `low`, `medium`, `high`, `xhigh`, and `default`. `default` omits `thinkingConfig` and lets the model choose; it does **not** disable thinking. Gemini 2.5 models use `default` here because they do not accept `thinkingLevel`.

New selections use `default` thinking unless you choose another level. `/search-model <tool> default` removes the saved model override. If the restored model does not support the previous thinking level, the tool uses `default` thinking. The reset restores the corresponding Google Cloud environment model if set; otherwise the tool becomes unconfigured.

Changes apply to the next tool call without a restart. Each result includes its configured `thinkingLevel`. Supported levels depend on the model; use `default` if the backend rejects the override. Lower thinking may reduce latency, but does not limit web search or page retrieval time.

### Vertex AI authentication

**Managed (optional):** Install or update `@nilskluewer/pi-gcp-agent-platform` (1.0.0 or later), run `/reload`, then configure `/gcp-setup`. In `/search-setup`, choose **Google Cloud → Authentication → Use /gcp-setup**, check the project and location before selecting the connection, then select search models. The GCP package handles Application Default Credentials (ADC), a service account JSON key, or service account impersonation. No token or key is copied into search settings. A missing integration or changed project/location stops search until you reselect the managed target or choose Standalone. Changing credentials for the same target in `/gcp-setup` applies to managed search as well.

**Standalone (default):** No companion package required. If Pi cannot find `gcloud`, install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), check `gcloud --version` and restart Pi from that terminal. If the login expires, run `gcloud auth login`, then **Test connection**. Authentication follows this order:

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

Both paths require Vertex AI to be enabled, billing to be configured, and the selected models to be available in your project and region. Organization restrictions can still block access. Standalone gcloud login and managed ADC login (`gcloud auth application-default login`) are separate.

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
