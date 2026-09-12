# CommitLoom v0.2.0 — OpenCode Zen and local Ollama

Generate commit messages with two new providers alongside NVIDIA and OpenRouter.

## What's changed

- **OpenCode Zen:** secure API key storage, a live model catalog, custom model IDs, and native endpoint routing for supported model families.
- **Ollama (local):** no API key required. Configure your server URL and select an installed local model. Cloud aliases and known embedding-only models are excluded.
- Actionable errors for missing models, unreachable Ollama servers, exhausted Zen credits, timeouts, and unfinished responses.
- 21 automated provider tests covering new integrations and existing NVIDIA/OpenRouter behavior.

## Install or update

1. Download `commitloom-0.2.0.vsix` from this release.
2. In VS Code, open Extensions (`Ctrl+Shift+X`) → `…` → **Install from VSIX…** and select the file.
3. Reload VS Code if prompted.
4. Run **CommitLoom: Configure Provider** and choose **OpenCode Zen** or **Ollama (local)**.
5. For Zen, paste your key from [OpenCode Zen](https://opencode.ai/zen), then select a model.
6. For Ollama, start the server and pull a local model first (for example, `ollama pull qwen2.5-coder:7b`), then accept the default server URL and pick the model.

Existing NVIDIA and OpenRouter keys remain in VS Code SecretStorage. The shared model setting resets when switching providers through the setup command. Full setup and troubleshooting: [README.md](README.md).

Full changelog: [CHANGELOG.md](https://github.com/SupunLiyanage88/CommitLoom/blob/main/CHANGELOG.md)
