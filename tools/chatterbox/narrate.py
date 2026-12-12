"""Local Chatterbox Multilingual narration.

Reads a JSON job path from argv. Writes one WAV per scene. Prints one JSON
object on stdout. Does not call a speech API. Model weights, if missing, are
downloaded once into the local Hugging Face cache and then reused offline.
"""

from __future__ import annotations

import json
import resource
import sys
import time
from pathlib import Path


def rss_bytes() -> int:
    value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # macOS reports bytes. Linux reports kilobytes.
    return value if sys.platform == "darwin" else value * 1024


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: narrate.py job.json")
    spec = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    language = spec["language"]
    if language not in ("he", "en"):
        raise SystemExit(f"unsupported language {language}")
    reference = spec.get("reference")
    started = time.perf_counter()
    import torch
    import torchaudio as ta
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    # chatterbox-tts 0.1.7 loads the published multilingual checkpoint
    # (t3_mtl23ls_v2) and does not take a t3_model argument.
    model = ChatterboxMultilingualTTS.from_pretrained(device=device)
    # The published package still downloads the V2 checkpoint. V3 loads into the
    # same network (verified: no missing or unexpected weights) and is the
    # checkpoint the model card recommends.
    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file as load_safetensors

    try:
        v3_path = hf_hub_download("ResembleAI/chatterbox", "t3_mtl23ls_v3.safetensors", local_files_only=True)
    except Exception:
        v3_path = hf_hub_download("ResembleAI/chatterbox", "t3_mtl23ls_v3.safetensors")
    v3_state = load_safetensors(v3_path)
    if "model" in v3_state:
        v3_state = v3_state["model"][0]
    model.t3.load_state_dict(v3_state)
    model.t3.to(device).eval()
    load_sec = time.perf_counter() - started
    scenes = []
    for scene in spec["scenes"]:
        text = str(scene["text"]).strip()
        if not text:
            continue
        tick = time.perf_counter()
        kwargs = {"language_id": language, "cfg_weight": float(spec.get("cfgWeight", 0.5))}
        if reference:
            kwargs["audio_prompt_path"] = reference
        wav = model.generate(text, **kwargs)
        if wav.ndim == 1:
            wav = wav.unsqueeze(0)
        target = Path(scene["wav"])
        target.parent.mkdir(parents=True, exist_ok=True)
        ta.save(str(target), wav.detach().cpu(), model.sr)
        scenes.append(
            {
                "id": scene["id"],
                "generateSec": round(time.perf_counter() - tick, 3),
                "durationSec": round(float(wav.shape[-1]) / float(model.sr), 3),
                "wav": str(target),
            }
        )
    print(
        "CHATTERBOX_RESULT "
        + json.dumps(
            {
                "engine": "chatterbox",
                "device": device,
                "language": language,
                "loadSec": round(load_sec, 3),
                "maxRssBytes": rss_bytes(),
                "sampleRate": int(model.sr),
                "scenes": scenes,
            }
        )
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 — the parent process shows this and does not call another engine
        import traceback
        traceback.print_exc()
        print(f"chatterbox: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
