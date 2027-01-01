<p align="center">
  <img src="images/CommitLoom_logo.png" width="512" alt="CommitLoom logo">
</p>

# CommitLoom

Generate meaningful git commit messages with AI — in one click, right from Source Control. Supports **NVIDIA**, **OpenRouter**, **OpenAI**, **Claude**, and **local Ollama**, with secret scanning built in.

**Recommended: OpenRouter** for the most reliable commit-message generation experience in CommitLoom.

## Features

- ✨ One-click generation from the Source Control title bar or Command Palette
- 🤖 Five providers: NVIDIA, OpenRouter, OpenAI, Claude, and Ollama
- 🏠 Keyless local generation with Ollama and an installed-model picker
- 📝 Conventional, simple, gitmoji, or fully custom commit styles
- 🔒 Diffs are scanned for secrets **before** anything leaves your machine
- ✍️ Messages auto-fill the commit box — never auto-committed, you always review first

## Quick start with Ollama

Generate a commit message on your own machine using an installed Ollama chat model. No API key is required.

1. Install and open [Ollama](https://ollama.com/download). If the server is stopped, run `ollama serve` and leave that terminal open.
2. In a terminal connected to that server, download a model that fits your hardware, for example `ollama pull qwen2.5-coder:7b`. Run `ollama list` to confirm it is installed.
3. In the VS Code Command Palette, run **CommitLoom: Configure Provider** and select **Ollama (local)**. Accept `http://localhost:11434` for a server on the same machine, then pick your model.
4. Stage a change and run **CommitLoom: Generate Commit Message**. Review the result in the Source Control commit box before committing.

With Remote SSH, WSL, or Dev Containers, `localhost` refers to the VS Code extension host. If Ollama runs elsewhere, enter its reachable base URL during setup. The diff goes to that server.

## Set up a cloud provider

Cloud providers use their own API keys, stored in VS Code SecretStorage, never in `settings.json`. Choose a provider with **CommitLoom: Configure Provider**.

### OpenRouter (recommended, free tier available)

1. Go to [openrouter.ai](https://openrouter.ai) and sign up / sign in.
2. Open the **Keys** page: [openrouter.ai/keys](https://openrouter.ai/keys).
3. Click **Create Key**, name it (e.g. `CommitLoom`), and copy it — it's shown only once.
4. Back in VS Code: `Ctrl+Shift+P` → **CommitLoom: Configure Provider** → **OpenRouter** → paste the key.
5. Pick a model (default: Free Models Router — no credits needed) or enter any `provider/model` ID from [openrouter.ai/models](https://openrouter.ai/models).
6. Optional: paid models need credits — top up at [openrouter.ai/credits](https://openrouter.ai/credits).

### NVIDIA (free to start)

1. Go to [build.nvidia.com](https://build.nvidia.com) and sign in (or create a free NVIDIA account).
2. Open your profile menu → **API Keys** (or visit `build.nvidia.com` → keys section).
3. Click **Generate Key**, give it a name, and copy it — it's shown only once.
4. Back in VS Code: `Ctrl+Shift+P` → **CommitLoom: Configure Provider** → **NVIDIA** → paste the key.
5. Pick a model (recommended: DeepSeek V4 Pro) or enter a custom model ID.

### OpenAI

1. Get an API key at https://platform.openai.com/api-keys → in VS Code run **CommitLoom: Configure Provider** → **OpenAI** → paste the key → pick `gpt-4o-mini` (recommended) or enter a custom model ID.

### Claude

1. Get an API key at https://console.anthropic.com/settings/keys → in VS Code run **CommitLoom: Configure Provider** → **Claude** → paste the key → pick `claude-sonnet-4-20250514` (recommended) or enter a custom model ID.

## How it works

1. **Stage your changes** in Source Control (`git add`, or stage in the UI).
2. Press the CommitLoom button <img src="images/icon_v2.png" width="18" alt="CommitLoom generate icon"> in the Source Control title bar (top-right of the Source Control view) — or run **CommitLoom: Generate Commit Message** from the Command Palette.
3. If nothing is staged, CommitLoom asks: generate from unstaged changes, stage everything, or cancel.
4. Your diff is **scanned for secrets first**. If anything looks like a key or token, you choose: **Redact and continue**, **Send anyway**, or **Cancel**.
5. The AI writes your commit message and drops it **straight into the commit box**. Review it, tweak if you like, then commit yourself. A notification offers **Regenerate** for another try.

Large diffs are truncated per file (largest first, lockfiles always summarized) and you'll be told which files were summarized.

## Settings

| Setting | Default | Description |
|---|---|---|
| `commitloom.provider` | `"nvidia"` | AI provider: `nvidia`, `openrouter`, `openai`, `claude`, or `ollama`. Switch via Configure Provider. |
| `commitloom.model` | (provider default) | Model ID. Change via Configure Provider (rated/catalog picker or custom ID). |
| `commitloom.ollama.baseUrl` | `"http://localhost:11434"` | Ollama server base URL. Configured per machine; omit `/api` or `/v1`. |
| `commitloom.ollama.contextWindow` | `16384` | Ollama context window in tokens. Configured per machine; use a value supported by your model and hardware. |
| `commitloom.commitStyle` | `"conventional"` | `conventional` \| `simple` \| `gitmoji` \| `custom`. |
| `commitloom.maxDiffSize` | `30000` | Max diff characters before per-file truncation kicks in. |
| `commitloom.customInstructions` | `""` | Extra prompt guidance (used as the style when `commitStyle` is `custom`). |

> `commitloom.model` is shared between providers. Leave it empty to use the provider default (the first installed local chat model for Ollama). Switching providers via **Configure Provider** resets it before model selection. When changing the provider directly in settings, clear or update the model too.

### Ollama troubleshooting

- **Model missing from the picker?** Check the server URL and run `ollama list` against that server. CommitLoom lists installed models, excludes known cloud aliases and models marked as embedding-only, and leaves downloads to you.
- **Slow generation or limited memory?** Each attempt allows up to ten minutes. Try a smaller model. If you lower `commitloom.ollama.contextWindow` from its default of 16384 tokens, also lower `commitloom.maxDiffSize` so the diff and instructions fit.
- **Blank or malformed message?** CommitLoom requests structured output and retries a blank or invalid answer once. If the model runs out of output tokens or returns unfinished text, retry with a smaller diff or choose another local chat model.

### NVIDIA troubleshooting

If NVIDIA returns an empty message, choose **DeepSeek V4 Pro** or **Nemotron 3.5 Lightning** via **Configure Provider**. CommitLoom disables thinking for these models so the output budget goes to the commit message. Other NVIDIA models receive a larger output budget, and NVIDIA requests can take up to 120 seconds. If a saved model is no longer available, select a current model from the picker.

## Privacy & security

- Diffs are sent to the selected AI provider **only** to generate the message — nothing else.
- Secret scanning runs locally before any network call.
- API keys live in VS Code SecretStorage, never in settings files or the repo.
- With Ollama and a local model, inference runs on the configured Ollama server. Using a server on another machine sends the diff to that machine. Known cloud aliases are rejected before sending the diff. For Ollama's server-wide local-only mode, see [disabling cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for build instructions and the provider architecture.
