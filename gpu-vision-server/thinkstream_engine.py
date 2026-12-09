"""
Native ThinkStream Live Inference Adapter for Animate
-----------------------------------------------------
Directly integrates the bundled `ThinkStream` repository
(ECCV 2026: "Thinking in Streaming Video", CASIA-IVA-Lab/ThinkStream)
into Animate's real-time WebSocket/HTTP vision server.

Features:
- Watch-Think-Speak paradigm (<think>...</think> + <response> / <silent>)
- Reasoning-Compressed Streaming Memory (RCSM) via StreamingWindowInferenceEngine
  (evicts old visual KV blocks automatically while retaining compact <think> traces)
- CUDA Graph decode & KV-cache eviction with FlashAttention + FlashInfer sampling
- Live base64 JPEG chunk ingestion (no pre-recorded .mp4 required)
- Mid-stream live query injection & session reset
"""

from __future__ import annotations

import base64
import gc
import io
import math
import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Ensure bundled ThinkStream repo is importable
DEFAULT_REPO_DIR = Path(__file__).resolve().parent.parent / "ThinkStream"
THINKSTREAM_REPO_DIR = Path(os.getenv("THINKSTREAM_REPO_DIR", str(DEFAULT_REPO_DIR))).resolve()
if THINKSTREAM_REPO_DIR.exists() and str(THINKSTREAM_REPO_DIR) not in sys.path:
    sys.path.insert(0, str(THINKSTREAM_REPO_DIR))


def parse_thinkstream_output(raw_text: str) -> Dict[str, Any]:
    """
    Parse ThinkStream Watch-Think-Speak output into structured fields:
      <think>compact internal reasoning</think>
      <response>spoken observation or answer</response>  (or <silent>)
    """
    text = (raw_text or "").strip()
    if text.endswith("<|im_end|>"):
        text = text[: -len("<|im_end|>")].strip()

    thoughts: List[str] = []
    remainder = text

    if "</think>" in text:
        parts = text.split("</think>")
        for block in parts[:-1]:
            cleaned = block.strip()
            if "<think>" in cleaned:
                cleaned = cleaned.split("<think>", 1)[1].strip()
            if cleaned:
                thoughts.append(cleaned)
        remainder = parts[-1].strip()
    elif "<think>" in text:
        # Unclosed <think> (e.g. partial output)
        thoughts.append(text.split("<think>", 1)[1].strip())
        remainder = ""

    is_silent = False
    response = remainder

    if "<silent>" in remainder:
        is_silent = True
        response = remainder.replace("<silent>", "").strip()

    if "<response>" in response:
        response = response.split("<response>", 1)[1].strip()
    response = response.replace("</response>", "").replace("<|im_end|>", "").strip()

    thought = " ".join(thoughts).strip()
    if response:
        phase = "speak"
        is_silent = False
    elif is_silent:
        phase = "silent"
    elif thought:
        phase = "think"
    else:
        phase = "watch"

    return {
        "phase": phase,
        "thought": thought,
        "response": response,
        "is_silent": is_silent,
        "raw": text,
    }


def _smart_dimensions(width: int, height: int, factor: int, min_pixels: int, max_pixels: int) -> Tuple[int, int]:
    """Compute (h, w) multiples of `factor` within [min_pixels, max_pixels] matching Qwen-VL."""
    h_bar = max(factor, round(height / factor) * factor)
    w_bar = max(factor, round(width / factor) * factor)
    if h_bar * w_bar > max_pixels:
        beta = math.sqrt((height * width) / max_pixels)
        h_bar = max(factor, math.floor(height / beta / factor) * factor)
        w_bar = max(factor, math.floor(width / beta / factor) * factor)
    elif h_bar * w_bar < min_pixels:
        beta = math.sqrt(min_pixels / max(1, height * width))
        h_bar = math.ceil(height * beta / factor) * factor
        w_bar = math.ceil(width * beta / factor) * factor
    return int(h_bar), int(w_bar)


@dataclass
class ThinkStreamConfig:
    model_id: str = field(
        default_factory=lambda: os.getenv("THINKSTREAM_MODEL_ID", "CASIA-IVA-Lab/ThinkStream-3B")
    )
    model_type: str = field(
        default_factory=lambda: os.getenv("THINKSTREAM_MODEL_TYPE", "qwen2.5vl").lower()
    )
    device: str = field(default_factory=lambda: os.getenv("THINKSTREAM_DEVICE", "cuda:0"))
    max_len: int = field(default_factory=lambda: int(os.getenv("THINKSTREAM_MAX_LEN", "16384")))
    frames_per_chunk: int = field(
        default_factory=lambda: int(os.getenv("THINKSTREAM_FRAMES_PER_CHUNK", "2"))
    )
    max_new_tokens: int = field(
        default_factory=lambda: int(os.getenv("THINKSTREAM_MAX_NEW_TOKENS", "48"))
    )
    max_think_tokens: int = field(
        default_factory=lambda: int(os.getenv("THINKSTREAM_MAX_THINK_TOKENS", "24"))
    )
    min_pixels: int = field(
        default_factory=lambda: int(os.getenv("THINKSTREAM_MIN_PIXELS", "100352"))
    )
    max_pixels: int = field(
        default_factory=lambda: int(os.getenv("THINKSTREAM_MAX_PIXELS", "150528"))
    )
    video_flex_window_size: Optional[int] = field(
        default_factory=lambda: (
            int(os.environ["THINKSTREAM_WINDOW_SIZE"])
            if os.getenv("THINKSTREAM_WINDOW_SIZE")
            else None
        )
    )
    temperature: float = field(
        default_factory=lambda: float(os.getenv("THINKSTREAM_TEMPERATURE", "0.7"))
    )
    top_p: float = field(default_factory=lambda: float(os.getenv("THINKSTREAM_TOP_P", "0.95")))
    top_k: int = field(default_factory=lambda: int(os.getenv("THINKSTREAM_TOP_K", "50")))
    system_prompt_extra: str = field(
        default_factory=lambda: os.getenv(
            "THINKSTREAM_SYSTEM_EXTRA",
            " You are Animate's real-time Watch-Think-Speak visual cortex for Zohar and Yuki. Keep thoughts compact and responses crisp (<25 words).",
        )
    )


def check_thinkstream_environment() -> Dict[str, Any]:
    """Probe whether the bundled ThinkStream repo and CUDA dependencies are available."""
    info: Dict[str, Any] = {
        "repo_path": str(THINKSTREAM_REPO_DIR),
        "repo_exists": (THINKSTREAM_REPO_DIR / "thinkstream" / "model" / "inference.py").exists(),
        "cuda_available": False,
        "torch_version": None,
        "gpu_name": None,
        "ready": False,
        "missing": [],
    }

    for mod in ("torch", "transformers", "PIL", "flash_attn"):
        try:
            __import__(mod)
        except Exception:
            info["missing"].append(mod)

    try:
        import torch  # type: ignore

        info["torch_version"] = torch.__version__
        info["cuda_available"] = bool(torch.cuda.is_available())
        if info["cuda_available"]:
            info["gpu_name"] = torch.cuda.get_device_name(0)
    except Exception:
        pass

    info["ready"] = bool(info["repo_exists"] and info["cuda_available"] and not info["missing"])
    return info


class ThinkStreamLiveRunner:
    """
    Stateful GPU runner wrapping ThinkStream's `StreamingWindowInferenceEngine`.
    Maintains persistent KV cache across live WebSocket video chunks with automatic
    RCSM visual-block eviction.
    """

    def __init__(self, config: Optional[ThinkStreamConfig] = None):
        self.config = config or ThinkStreamConfig()
        self._lock = threading.Lock()
        self.processor: Any = None
        self.model: Any = None
        self.engine: Any = None
        self.think_end_token_id: int = -1
        self.video_flex_window_size: int = 20
        self.chunk_idx: int = 0
        self.rcsm_traces: List[str] = []
        self.loaded: bool = False
        self.load_error: Optional[str] = None
        self._system_prompt: str = ""
        self._chat_template_wo_system: str = ""
        self._compute_position_ids: Any = None
        self._think_budget_sample: Any = None

    def load(self) -> None:
        """Load the ThinkStream model, processor, and capture CUDA Graphs."""
        with self._lock:
            if self.loaded:
                return

            env = check_thinkstream_environment()
            if not env["repo_exists"]:
                raise RuntimeError(f"ThinkStream repository not found at {THINKSTREAM_REPO_DIR}")
            if not env["cuda_available"]:
                raise RuntimeError(
                    "ThinkStream StreamingWindowInferenceEngine requires a CUDA GPU with FlashAttention 2."
                )

            import torch
            from transformers import AutoProcessor
            from thinkstream.model import (
                DEFAULT_VIDEO_FLEX_WINDOW_SIZE,
                MODEL_CLS,
                get_text_config,
            )
            from thinkstream.model.inference import (
                StreamingWindowInferenceEngine,
                think_budget_sample,
            )
            from thinkstream.data.stream_data_processor import (
                QWEN_TEMPLATE_WO_SYSTEM,
                SYSTEM_PROMPT,
                compute_position_ids,
            )

            gc.collect()
            torch.cuda.empty_cache()

            cfg = self.config
            if cfg.model_type not in MODEL_CLS:
                raise ValueError(
                    f"Unsupported THINKSTREAM_MODEL_TYPE={cfg.model_type!r}; choose from {list(MODEL_CLS.keys())}"
                )

            processor = AutoProcessor.from_pretrained(cfg.model_id)
            vp = processor.video_processor
            vp.min_pixels = cfg.min_pixels
            vp.max_pixels = cfg.max_pixels
            if hasattr(vp, "size") and isinstance(vp.size, dict):
                vp.size["shortest_edge"] = cfg.min_pixels
                vp.size["longest_edge"] = cfg.max_pixels

            model = MODEL_CLS[cfg.model_type].from_pretrained(
                cfg.model_id,
                torch_dtype=torch.bfloat16,
                attn_implementation="flash_attention_2",
                device_map=cfg.device,
            )
            if hasattr(model.config, "text_config") and model.config.text_config is not None:
                model.config.text_config._attn_implementation = "flash_attention_2_infer"
            else:
                model.config._attn_implementation = "flash_attention_2_infer"
            model.eval()

            text_config = get_text_config(model.config)
            video_token_id = processor.tokenizer.convert_tokens_to_ids(["<|video_pad|>"])[0]
            window_size = cfg.video_flex_window_size or getattr(
                model.config, "video_flex_window_size", DEFAULT_VIDEO_FLEX_WINDOW_SIZE
            )

            engine = StreamingWindowInferenceEngine(
                model,
                batch_size=1,
                max_len=cfg.max_len,
                num_hidden_layers=text_config.num_hidden_layers,
                num_key_value_heads=text_config.num_key_value_heads,
                head_dim=text_config.hidden_size // text_config.num_attention_heads,
                vocab_size=text_config.vocab_size,
                pad_token_id=model.generation_config.pad_token_id,
                eos_token_ids=model.generation_config.eos_token_id,
                video_token_id=video_token_id,
                video_flex_window_size=window_size,
                device=cfg.device,
            )

            self.processor = processor
            self.model = model
            self.engine = engine
            self.video_flex_window_size = int(window_size)
            self.think_end_token_id = int(processor.tokenizer.convert_tokens_to_ids("</think>"))
            self._system_prompt = SYSTEM_PROMPT + cfg.system_prompt_extra
            self._chat_template_wo_system = QWEN_TEMPLATE_WO_SYSTEM
            self._compute_position_ids = compute_position_ids
            self._think_budget_sample = think_budget_sample
            self.chunk_idx = 0
            self.rcsm_traces = []
            self.loaded = True
            self.load_error = None

    def reset_session(self) -> None:
        """Reset KV cache and RCSM sliding window for a fresh live video stream."""
        with self._lock:
            if self.engine is not None:
                self.engine.reset()
            self.chunk_idx = 0
            self.rcsm_traces = []

    def get_stats(self) -> Dict[str, Any]:
        kv_tokens = 0
        window_used = 0
        if self.engine is not None:
            try:
                kv_tokens = int(self.engine.decoder.cache_seqlens[0, 0].item())
                window_used = int(self.engine._window_count[0].item())
            except Exception:
                pass
        return {
            "loaded": self.loaded,
            "load_error": self.load_error,
            "model_id": self.config.model_id,
            "model_type": self.config.model_type,
            "chunk_idx": self.chunk_idx,
            "kv_cache_tokens": kv_tokens,
            "max_len": self.config.max_len,
            "window_used": window_used,
            "window_max": self.video_flex_window_size,
            "rcsm_traces_count": len(self.rcsm_traces),
            "max_think_tokens": self.config.max_think_tokens,
        }

    def _decode_frames_to_tensor(self, frames_b64: List[str]):
        """Decode base64 JPEGs into a Qwen-VL compatible (T, 3, H, W) uint8 tensor."""
        import numpy as np
        import torch
        from PIL import Image

        pil_frames: List[Image.Image] = []
        for raw in frames_b64:
            if "," in raw and raw.startswith("data:"):
                raw = raw.split(",", 1)[1]
            img = Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")
            pil_frames.append(img)

        if not pil_frames:
            raise ValueError("No valid video frames supplied.")

        # Qwen-VL temporal patch size is 2: ensure at least 2 frames and even frame count
        if len(pil_frames) == 1:
            pil_frames.append(pil_frames[0])
        elif len(pil_frames) % 2 == 1:
            pil_frames = pil_frames[-self.config.frames_per_chunk :]
            if len(pil_frames) % 2 == 1:
                pil_frames.append(pil_frames[-1])

        vp = self.processor.video_processor
        ip = self.processor.image_processor
        patch_size = getattr(vp, "patch_size", getattr(ip, "patch_size", 14))
        merge_size = getattr(ip, "merge_size", 2)
        factor = int(patch_size) * int(merge_size)

        w0, h0 = pil_frames[0].size
        target_h, target_w = _smart_dimensions(
            w0, h0, factor, self.config.min_pixels, self.config.max_pixels
        )

        arrays = []
        for img in pil_frames:
            if img.size != (target_w, target_h):
                img = img.resize((target_w, target_h), Image.BICUBIC)
            arr = np.asarray(img, dtype=np.uint8)  # (H, W, 3)
            arrays.append(np.transpose(arr, (2, 0, 1)))  # (3, H, W)

        return torch.from_numpy(np.stack(arrays, axis=0))  # (T, 3, H, W)

    def process_chunk(
        self,
        frames_b64: List[str],
        *,
        query: Optional[str] = None,
        chunk_duration_sec: float = 1.0,
        source_label: str = "live stream",
        max_think_tokens: Optional[int] = None,
        max_new_tokens: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Feed one live temporal video chunk (+ optional mid-stream user query) into
        ThinkStream's persistent StreamingWindowInferenceEngine and return Watch-Think-Speak output.
        """
        with self._lock:
            if not self.loaded:
                self.load()

            import torch

            # Guard static KV cache capacity: auto-reset cleanly if near ceiling
            cur_kv = int(self.engine.decoder.cache_seqlens[0, 0].item())
            if cur_kv >= self.config.max_len - 1024:
                self.engine.reset()
                self.chunk_idx = 0

            t0 = time.monotonic()
            video_tensor = self._decode_frames_to_tensor(frames_b64)
            n_frames = int(video_tensor.shape[0])
            chunk_fps = max(1.0, n_frames / max(0.25, float(chunk_duration_sec)))

            user_content: List[Dict[str, Any]] = [{"type": "video", "video": f"live://{source_label}"}]
            if query and query.strip():
                user_content.append({"type": "text", "text": "\n" + query.strip()})

            is_first = self.chunk_idx == 0
            if is_first:
                messages = [
                    {"role": "system", "content": self._system_prompt},
                    {"role": "user", "content": user_content},
                ]
                text_prompt = self.processor.apply_chat_template(
                    messages,
                    tokenize=False,
                    add_generation_prompt=True,
                )
            else:
                messages = [{"role": "user", "content": user_content}]
                text_prompt = self.processor.apply_chat_template(
                    messages,
                    tokenize=False,
                    add_generation_prompt=True,
                    chat_template=self._chat_template_wo_system,
                )

            proc_kwargs: Dict[str, Any] = {
                "text": [text_prompt],
                "videos": [video_tensor],
                "return_tensors": "pt",
            }
            if self.config.model_type == "qwen3vl":
                proc_kwargs["do_resize"] = False
                proc_kwargs["video_metadata"] = [
                    {
                        "fps": chunk_fps,
                        "total_num_frames": n_frames,
                        "frames_indices": list(range(n_frames)),
                    }
                ]
            else:
                proc_kwargs["fps"] = [chunk_fps]

            inputs = self.processor(**proc_kwargs)
            inputs_for_rope = dict(inputs)
            inputs_for_rope["video_chunk_size"] = float(chunk_duration_sec)
            inputs["position_ids"] = self._compute_position_ids(
                inputs_for_rope,
                self.processor,
                self.config.model_type,
            )
            inputs.pop("second_per_grid_ts", None)
            inputs = inputs.to(self.engine.device)

            think_budget = int(max_think_tokens or self.config.max_think_tokens)
            gen_budget = int(max_new_tokens or self.config.max_new_tokens)

            sample_kwargs = None
            sample_fn = None
            if self.think_end_token_id >= 0:
                sample_fn = self._think_budget_sample
                sample_kwargs = {
                    "think_end_token_id": self.think_end_token_id,
                    "max_think_tokens": think_budget,
                }

            generated = self.engine.generate(
                **inputs,
                num_generations=1,
                max_new_tokens=gen_budget,
                top_k=self.config.top_k,
                top_p=self.config.top_p,
                temperature=self.config.temperature,
                sample=sample_fn,
                sample_kwargs=sample_kwargs,
            )

            decoded = self.processor.batch_decode([generated[0]])[0]
            parsed = parse_thinkstream_output(decoded)
            self.chunk_idx += 1

            if parsed["thought"]:
                self.rcsm_traces.append(parsed["thought"])
                if len(self.rcsm_traces) > 32:
                    self.rcsm_traces = self.rcsm_traces[-32:]

            latency_ms = int((time.monotonic() - t0) * 1000)
            stats = self.get_stats()

            scene_summary = parsed["response"] or parsed["thought"] or ""
            return {
                "chunkIdx": self.chunk_idx,
                "phase": parsed["phase"],
                "thought": parsed["thought"],
                "response": parsed["response"],
                "isSilent": parsed["is_silent"],
                "sceneUnderstanding": scene_summary[:240],
                "hasQuery": bool(query and query.strip()),
                "latencyMs": latency_ms,
                "kvCacheTokens": stats["kv_cache_tokens"],
                "windowUsed": stats["window_used"],
                "windowMax": stats["window_max"],
                "rcsmCount": len(self.rcsm_traces),
                "backend": f"ThinkStream ({self.config.model_id})",
            }
