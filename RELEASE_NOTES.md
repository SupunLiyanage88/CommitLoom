# CommitLoom v0.3.0

Generate commit messages with an installed Ollama model, or connect directly to OpenAI or Claude. NVIDIA and OpenRouter are also available. If you previously used OpenCode Zen, run **CommitLoom: Configure Provider** to choose a supported provider.

## Install or update

Download `commitloom-0.3.0.vsix` from the release assets. In the VS Code Command Palette, run **Extensions: Install from VSIX...** and select the downloaded file.

## Try Ollama

1. Start Ollama and pull a local chat model, for example with `ollama pull qwen2.5-coder:7b`.
2. Run **CommitLoom: Configure Provider**, choose **Ollama (local)**, confirm your server URL, and select the installed model. The default URL is `http://localhost:11434`.
3. Stage a change and run **CommitLoom: Generate Commit Message**. Review the generated text in Source Control.

For remote development and local model troubleshooting, see the [Ollama quick start](https://github.com/SupunLiyanage88/CommitLoom/blob/v0.3.0/README.md#quick-start-with-ollama). See the [changelog](https://github.com/SupunLiyanage88/CommitLoom/blob/v0.3.0/CHANGELOG.md) for the full version history.
