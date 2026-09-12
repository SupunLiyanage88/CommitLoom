<p align="center">
  <img src="images/CommitLoom_logo.png" width="512" alt="CommitLoom logo">
</p>

# CommitLoom

Generate meaningful git commit messages with AI — in one click, right from Source Control. Supports **NVIDIA**, **OpenRouter**, **OpenCode Zen**, and **local Ollama models**, with secret scanning built in.

**Recommended: OpenRouter** for the most reliable commit-message generation experience in CommitLoom.

## Features

- ✨ One-click generation from the Source Control title bar or Command Palette
- 🤖 Four providers: NVIDIA, OpenRouter, OpenCode Zen, and Ollama
- 🏠 Keyless local generation with Ollama and an installed-model picker
- 🌐 OpenCode Zen with a live model catalog and secure API key storage
- 📝 Conventional, simple, gitmoji, or fully custom commit styles
- 🔒 Diffs are scanned for secrets **before** anything leaves your machine
- ✍️ Messages auto-fill the commit box — never auto-committed, you always review first

## Install

**From the VS Code Marketplace** (once published): open the Extensions view (`Ctrl+Shift+X`), search **CommitLoom**, click Install.

**From a `.vsix` file**: Extensions view → `…` menu → **Install from VSIX…** → pick `commitloom-0.2.1.vsix`. Or from a terminal:

```sh
code --install-extension commitloom-0.2.1.vsix
```

## Configure a provider

Cloud providers use their own API keys, stored in VS Code SecretStorage, never in `settings.json`. **Ollama needs no API key.** Choose a provider with **CommitLoom: Configure Provider**.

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

### OpenCode Zen

1. Sign in to [OpenCode Zen](https://opencode.ai/zen) and copy your API key.
2. In VS Code: `Ctrl+Shift+P` → **CommitLoom: Configure Provider** → **OpenCode Zen** → paste the key.
3. Select a model from the live catalog, or enter a custom Zen model ID. The default is `big-pickle`; availability and free offers can change.
4. Use IDs such as `big-pickle` or `deepseek-v4-flash`. An `opencode/` prefix is also accepted and removed automatically.

CommitLoom routes model families to Zen's Chat Completions, Responses, Anthropic Messages, or Gemini endpoint as listed in the [Zen documentation](https://opencode.ai/docs/zen/#endpoints). Paid models require Zen credits. If catalog loading fails, you can still enter a model ID manually.

### Ollama (local, no API key)

1. Install and start [Ollama](https://ollama.com/download).
2. Download a local model, for example: `ollama pull qwen2.5-coder:7b`. Choose a model size that fits your hardware.
3. If Ollama is not already running, start it with `ollama serve`.
4. In VS Code: `Ctrl+Shift+P` → **CommitLoom: Configure Provider** → **Ollama (local)**.
5. Accept `http://localhost:11434` (or enter your Ollama server URL), then select an installed local model.

The picker reads Ollama's [installed-model list](https://docs.ollama.com/api/tags). Cloud model entries and models marked as embedding-only are excluded. Models are never downloaded automatically. An empty `commitloom.model` uses the first available local chat model; select a model explicitly to keep that choice stable.

Each generation attempt allows up to 600 seconds for loading and inference, including CPU-only servers. If a model is missing, pull it first; for faster generation, try a smaller model or reduce `commitloom.maxDiffSize`. With Remote SSH, WSL, or Dev Containers, `localhost` refers to the machine running the extension host. Set `commitloom.ollama.baseUrl` to the Ollama server reachable from there.

Ollama generation uses [structured output](https://docs.ollama.com/capabilities/structured-outputs) so local models return commit fields instead of a prose explanation. Conventional Commits are assembled from the type, scope, description, and optional body; other styles use a message field. Blank or malformed answers are retried once, then reported separately. Reasoning-only and unfinished answers are never inserted into the commit box.

`commitloom.ollama.contextWindow` defaults to 16384 tokens to accommodate repository diffs. Larger context windows use more memory. If you reduce this setting, also reduce `commitloom.maxDiffSize` so the diff and instructions fit your model's context.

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
| `commitloom.provider` | `"nvidia"` | AI provider: `nvidia`, `openrouter`, `opencode-zen`, or `ollama`. Switch via Configure Provider. |
| `commitloom.model` | (provider default) | Model ID. Change via Configure Provider (rated/catalog picker or custom ID). |
| `commitloom.ollama.baseUrl` | `"http://localhost:11434"` | Ollama server base URL. Configured per machine; omit `/api` or `/v1`. |
| `commitloom.ollama.contextWindow` | `16384` | Ollama context window in tokens. Configured per machine; use a value supported by your model and hardware. |
| `commitloom.commitStyle` | `"conventional"` | `conventional` \| `simple` \| `gitmoji` \| `custom`. |
| `commitloom.maxDiffSize` | `30000` | Max diff characters before per-file truncation kicks in. |
| `commitloom.customInstructions` | `""` | Extra prompt guidance (used as the style when `commitStyle` is `custom`). |

> `commitloom.model` is shared between providers. Leave it empty to use the provider default (the first installed local chat model for Ollama). Switching providers via **Configure Provider** resets it before model selection. When changing the provider directly in settings, clear or update the model too.

### NVIDIA troubleshooting

If NVIDIA returns an empty message, choose **DeepSeek V4 Pro** or **Nemotron 3.5 Lightning** via **Configure Provider**. CommitLoom disables thinking for these models so the output budget goes to the commit message. Other NVIDIA models receive a larger output budget, and NVIDIA requests can take up to 120 seconds. If a saved model is no longer available, select a current model from the picker.

## Privacy & security

- Diffs are sent to the selected AI provider **only** to generate the message — nothing else.
- Secret scanning runs locally before any network call.
- API keys live in VS Code SecretStorage, never in settings files or the repo.
- With Ollama and a local model, inference runs on the configured Ollama server. Using a server on another machine sends the diff to that machine. Known cloud aliases are rejected before sending the diff. For Ollama's server-wide local-only mode, see [disabling cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for build instructions and the provider architecture.
