# Security Policy

## Supported Versions

Only the latest release of RigMatch gets security fixes.

| Version | Supported |
|---------|-----------|
| Latest  | Yes       |
| Older   | No        |

## Reporting a Vulnerability

**Please don't report security vulnerabilities through public GitHub Issues.**

Email them to me at **daveeuson@gmail.com**.

Include in your report:
- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix (optional)

I'll acknowledge your report within 48 hours. If it's confirmed, I'll release a fix as soon as practical and credit you (unless you'd rather stay anonymous).

## Scope

RigMatch is a local-only desktop app. It:
- Sends no telemetry, analytics, or usage data anywhere, ever. Nothing about what you test, score, or run leaves the machine.
- Connects out only to these hosts, and only for the reason given:
  - `ollama.com`: the model catalog, and the Ollama installer if you choose to download it
  - `github.com` / `api.github.com`: update checks
  - `developer.nvidia.com`: the newest CUDA toolkit version, only when you press a "check my computer" control. Automatic refreshes (launch, and the background poll that waits for Ollama to appear) never contact it.
  - `openrouter.ai`: only if you opt in to cloud-model judging and supply your own key
  - `huggingface.co`, and the Hugging Face download servers under `hf.co` that it redirects to: image and video model files, only when you press Download and agree to the model's terms. A download must start at `huggingface.co`, and every redirect it follows must stay on those two domains or it's refused. Before ComfyUI can see a file, RigMatch checks it against its published size and, where Hugging Face publishes one, its SHA-256. A file that fails the check twice is deleted, not kept. Opening a model's license from the download dialog also goes to `huggingface.co`.
  - the local Ollama instance at `127.0.0.1:11434`, and the ComfyUI instance you point RigMatch at, which must be a local address (`127.0.0.1:8188` by default)
- Stores no user accounts or passwords. If you opt in to cloud judging, your OpenRouter API key is stored locally in the app's own storage, and it's never sent anywhere except to OpenRouter itself.
- If you add a Hugging Face access token (needed only for gated models, whose publisher asks you to accept terms first), it's stored locally in the app's own storage, unencrypted, like the OpenRouter key. It's sent only to `huggingface.co`, only for a gated file, and never to the download server Hugging Face redirects to. A read-only token is all RigMatch needs. Clear Data removes it.
- Logs system metadata (CPU, GPU, RAM, hostname) to a local file only, and never sends that file anywhere automatically

Out of scope: vulnerabilities that need physical access to the machine, issues in Ollama itself, or theoretical attacks where the attacker already controls the local machine.

## Privacy

The bug report button opens a GitHub Issues form. Nothing is sent automatically. Any diagnostics in a bug report are there because you chose to include them.
