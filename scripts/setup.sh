#!/usr/bin/env bash
# One-time macOS setup: system tools, JS dependencies, Whisper model, Remotion browser, build.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
MODEL="${VF_WHISPER_MODEL:-large-v3-turbo}"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
warn() { printf '\033[33m!  %s\033[0m\n' "$1"; }

[[ "$(uname -s)" == "Darwin" ]] || warn "This script targets macOS; on other systems install ffmpeg and whisper.cpp manually."

step "Checking Node.js and pnpm"
node -e 'const [m]=process.versions.node.split(".").map(Number); if (m<22) { console.error("Node "+process.versions.node+" found; Node 22+ is required"); process.exit(1) }'
command -v pnpm >/dev/null || { echo "pnpm is missing: run 'corepack enable' or 'npm i -g pnpm'"; exit 1; }
echo "node $(node -v), pnpm $(pnpm -v)"

step "Installing FFmpeg and whisper.cpp"
if command -v brew >/dev/null; then
  for pkg in ffmpeg whisper-cpp; do
    if brew list --formula "$pkg" >/dev/null 2>&1; then echo "$pkg already installed"; else brew install "$pkg"; fi
  done
else
  warn "Homebrew not found (https://brew.sh). Install ffmpeg and whisper-cpp yourself, or set their paths in Settings."
fi

step "Installing JavaScript dependencies"
pnpm install

step "Building packages and apps"
pnpm build

step "Downloading Whisper model ($MODEL)"
mkdir -p workspace/models
MODEL_FILE="workspace/models/ggml-$MODEL.bin"
if [[ -s "$MODEL_FILE" ]]; then
  echo "$MODEL_FILE already present"
else
  curl -L --fail --retry 3 -C - -o "$MODEL_FILE.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  mv "$MODEL_FILE.part" "$MODEL_FILE"
fi

step "Preparing the Remotion headless browser"
(cd packages/video-engine && node -e 'require("@remotion/renderer").ensureBrowser().then(() => console.log("Chrome Headless Shell ready"))')

step "Checking the Codex CLI"
if command -v codex >/dev/null || [[ -x /Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex ]] || [[ -x /Applications/Codex.app/Contents/Resources/codex ]]; then
  echo "Codex CLI found. If not signed in yet, run: codex login"
else
  warn "Codex CLI not found. Install it (npm i -g @openai/codex) and run 'codex login', or use Manual JSON import in Settings."
fi

step "Running doctor"
node scripts/doctor.mjs || true

printf '\n\033[1;32mSetup complete.\033[0m Start the app with: pnpm dev  (or: pnpm start after pnpm build)\n'
