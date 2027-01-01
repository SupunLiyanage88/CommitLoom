# Changelog

All notable changes to CommitLoom will be documented here.

## [0.3.0] - 2027-01-01

- Add OpenAI and Claude as direct providers with separate API keys in VS Code SecretStorage and a model picker for each.
- Remove OpenCode Zen. If you previously used it, run **CommitLoom: Configure Provider** to select a supported provider.
- Expand the Ollama quick start with model installation checks, remote extension host setup, and troubleshooting for local generation.

## [0.2.1] — 2026-09-06

- Fix local Qwen prose responses being discarded and reported as empty by requesting structured commit fields from Ollama.
- Assemble Conventional Commits from validated fields and preserve simple, gitmoji, and custom message styles.
- Retry blank or malformed local answers once and distinguish missing answer text from invalid formatting.
- Add `commitloom.ollama.contextWindow` (default 16384 tokens) to fit larger diffs instead of relying on the server's smaller default.
- Allow local generation attempts up to 600 seconds for model loading and CPU inference.
- Add regression tests for the reproduced Qwen response, structured decoding, bounded retries, styles, and context settings.

## [0.2.0] — 2026-09-06

- Add OpenCode Zen with secure key storage, a live model picker, custom IDs, and routing for Chat Completions, Responses, Anthropic Messages, and Gemini models.
- Add keyless Ollama support with a configurable server URL and installed local model selection. Exclude cloud aliases and known embedding-only models before sending diffs.
- Report missing local models, connection failures, timeouts, API errors, and unfinished or empty answers.
- Make the generation setup prompt work for both keyed and keyless providers.
- Add regression coverage for both providers, configuration, endpoint routing, and provider switching.

## [0.1.1] — 2026-09-06

- Fix NVIDIA empty responses by disabling thinking for DeepSeek V4 and Nemotron Lightning, allowing more output tokens for other models, and extending the NVIDIA timeout to 120 seconds.
- Reject unfinished NVIDIA answers and reasoning-only responses with actionable errors.
- Remove NVIDIA picker entries absent from the hosted model catalog and explain unavailable-model errors.
- Use provider-specific defaults when the model setting is empty; reset the shared model when switching providers, including cancelled setup.
- Add provider regression tests (`npm test`).
- Recommend OpenRouter for the most reliable experience and document planned local Ollama support.

## [0.1.0] — 2026-09-05

First public release under the CommitLoom name.

- Two providers: NVIDIA (rated model picker, DeepSeek V4 Pro 9.8 by default) and OpenRouter (curated catalog defaulting to the Free Models Router, custom IDs supported) — each with its own API key in SecretStorage and its own model picker. Handles 402 (credits exhausted) and routing-error payloads.
- Shared `chatUtils.ts`: prompt builders, reasoning-dump sanitizer, and response parser reused by all providers.
- Reasoning-model support: `reasoning_content`/`reasoning` fields read as fallback when `content` is empty; token budget 300 → 1000; failures logged to the Output channel with the model ID.
- Auto-fill: generated messages go straight into the SCM commit box (no picker, never auto-commits); a notification offers Regenerate. Custom toolbar icon with light/dark variants.
- Secret scanner with Redact / Send anyway / Cancel; documented examples no longer false-positive.
- Per-file diff truncation with omitted-file reporting; default `maxDiffSize` 15000 → 30000.
- Commit styles: conventional, simple, gitmoji, custom (+ custom instructions).

## [0.0.1] — 2026-09-06

- Initial release.
- NVIDIA provider (`meta/llama-3.1-8b-instruct`) behind the `AIProvider` interface + `ProviderManager`.
- Staged/unstaged diff handling with per-file truncation and lockfile/generated-file summarization.
- Pre-send secret scanning with Redact / Send anyway / Cancel.
- `CommitLoom: Generate Commit Message` (palette + Source Control button) with progress, cancellation, and Retry on failure; writes to SCM input box, never auto-commits.
- `CommitLoom: Configure Provider` with `SecretStorage` API key storage and model override.
- `commitloom.*` settings schema + centralized `Settings.ts` loader.
- Edge cases: no repo, empty diff, missing key, truncation notice, empty provider response.
