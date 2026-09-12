# CommitLoom v0.2.1 — Ollama Qwen response fix

Fixes an error where local Qwen models returned prose explanations that CommitLoom discarded as an "empty response".

## What's changed

- Request structured commit fields from Ollama and assemble Conventional Commits from validated type, scope, description, and body fields.
- Preserve simple, gitmoji, and custom message styles, with one automatic retry for blank or malformed answers.
- Distinguish invalid formatting from a genuinely blank response; never use unfinished output or reasoning as a commit.
- Add a configurable Ollama context window, defaulting to 16384 tokens for larger diffs.
- Allow up to ten minutes per local generation attempt for model loading and CPU inference.
- 26 automated provider tests covering Ollama, Zen, NVIDIA, and OpenRouter.

## Install or update

1. Download `commitloom-0.2.1.vsix` from this release.
2. In VS Code, open Extensions (`Ctrl+Shift+X`) → `…` → **Install from VSIX…** and select the file.
3. Reload VS Code if prompted.
4. Run **CommitLoom: Configure Provider** and choose **OpenCode Zen** or **Ollama (local)**.
5. For Zen, paste your key from [OpenCode Zen](https://opencode.ai/zen), then select a model.
6. For Ollama, start the server and pull a local model first (for example, `ollama pull qwen2.5-coder:7b`), then accept the default server URL and pick the model.

Existing NVIDIA and OpenRouter keys remain in VS Code SecretStorage. The shared model setting resets when switching providers through the setup command. Full setup and troubleshooting: [README.md](README.md).

Full changelog: [CHANGELOG.md](https://github.com/SupunLiyanage88/CommitLoom/blob/main/CHANGELOG.md)
