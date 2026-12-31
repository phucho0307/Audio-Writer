"""
Trúc Ly on a rented GPU (modal.com), for chapters nobody has made yet.

The server's CPU takes about 12 minutes for an 8-minute chapter. A GPU is
only worth paying for while it speaks, so this one starts when a chapter is
asked for and stops IDLE_SECONDS after the last one. Modal bills by the
second, start-up included; nothing is billed while it is off.

No database or storage key is ever here: text comes in, audio goes back.

Try it:  modal run tools/vieneu/modal_app.py --text-file chapter.txt --out chapter.wav
"""

from __future__ import annotations

import time

import modal

OUT_RATE = 24_000
IDLE_SECONDS = 20
HF_HOME = "/models"


def load():
    from vieneu import Vieneu

    return Vieneu(mode="v3turbo", device="cuda")


def bake() -> None:
    """Fetch the model while the image is built, so a start never downloads it."""
    from vieneu import Vieneu

    Vieneu(mode="v3turbo", device="cpu", backend="pytorch")


image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("libsndfile1")
    .uv_pip_install(requirements=[__file__.replace("modal_app.py", "requirements-gpu.txt")])
    .env({"HF_HOME": HF_HOME, "PYTHONUTF8": "1"})
    .run_function(bake, cpu=4, memory=8192)
    # Everything is baked in; never reach for the network at start.
    .env({"HF_HUB_OFFLINE": "1"})
)

app = modal.App("nhipbut-voice", image=image)

with image.imports():
    from fastapi import Request, Response


@app.cls(
    # In order of price. L4 alone once had no machine free for many minutes.
    gpu=["L4", "A10", "L40S"],
    cpu=2,
    memory=8192,
    # One GPU at most, whatever is asked for: the ceiling on what an hour costs.
    max_containers=1,
    scaledown_window=IDLE_SECONDS,
    timeout=600,
)
class Voice:
    @modal.enter()
    def start(self) -> None:
        import torch

        began = time.time()
        self.gpu = torch.cuda.get_device_name(0)
        self.tts = load()
        self.loaded = time.time() - began
        # The first sentence builds the GPU's graphs; do it before a reader waits on it.
        self.tts.infer("Xin chào.", voice="Trúc Ly")
        self.ready = time.time() - began

    @modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
    async def http(self, request: Request, voice: str = "Trúc Ly") -> Response:
        """Text in, raw signed 16-bit mono PCM out. Only with the site's proxy token."""
        text = (await request.body()).decode("utf-8").strip()
        # The site sends this on purpose, to have the GPU up before a chapter is asked for.
        if not text:
            return Response("no text", status_code=400)
        data, took = self._speak(text, voice)
        print(took)
        return Response(
            data,
            media_type="application/octet-stream",
            headers={"X-Sample-Rate": str(OUT_RATE), "X-Pcm-Bytes": str(len(data))},
        )

    @modal.method()
    def speak(self, text: str, voice: str = "Trúc Ly") -> tuple[bytes, dict]:
        return self._speak(text, voice)

    def _speak(self, text: str, voice: str) -> tuple[bytes, dict]:
        import numpy as np
        import soxr

        began = time.time()
        wav = self.tts.infer(text, voice=voice)
        pcm = soxr.resample(wav, self.tts.sample_rate, OUT_RATE)
        data = (np.clip(pcm, -1.0, 1.0) * 32767).astype("<i2").tobytes()
        return data, {
            "gpu": self.gpu,
            "load_s": round(self.loaded, 1),
            "ready_s": round(self.ready, 1),
            "speak_s": round(time.time() - began, 1),
            "audio_s": round(len(data) / 2 / OUT_RATE, 1),
        }


@app.local_entrypoint()
def main(text_file: str, out: str, times: int = 2) -> None:
    import wave

    with open(text_file, encoding="utf-8") as f:
        text = f.read()
    for i in range(times):
        began = time.time()
        data, took = Voice().speak.remote(text)
        print(f"run {i + 1}: waited {time.time() - began:.1f}s in all, {took}")
        if i == 0:
            with wave.open(out, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(OUT_RATE)
                w.writeframes(data)
