#!/usr/bin/env bash
# Installs Chatterbox Multilingual into workspace/tools/chatterbox.
# The venv stays on this computer. No speech API key is configured.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
py="${CHATTERBOX_PYTHON_BOOTSTRAP:-}"
if [[ -z "$py" ]]; then
  if [[ -x /opt/homebrew/bin/python3.12 ]]; then py=/opt/homebrew/bin/python3.12
  elif command -v python3.12 >/dev/null 2>&1; then py="$(command -v python3.12)"
  else
    echo "Python 3.12 is required. Install it with: brew install python@3.12" >&2
    exit 1
  fi
fi
venv="$root/workspace/tools/chatterbox"
"$py" -m venv "$venv"
"$venv/bin/pip" install --upgrade pip
"$venv/bin/pip" install -r "$root/tools/chatterbox/requirements.txt"
echo "Chatterbox is installed at $venv"
echo "The first narration downloads the MIT weights into the local Hugging Face cache."
