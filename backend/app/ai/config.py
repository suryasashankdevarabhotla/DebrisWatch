"""Environment-backed provider configuration for DebrisWatch AI (never exposes secrets to frontend)."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
from typing import Literal

AIConnectivityStatus = Literal[
    "ai_connected",
    "local_assistant",
    "provider_error",
    "offline",
]


def _load_dotenv_if_present() -> None:
    """Lightweight .env loader without extra dependencies; never overrides existing env vars."""
    env_path = Path(__file__).resolve().parents[3] / ".env"
    if not env_path.exists():
        return
    try:
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


@dataclass(frozen=True)
class AIProviderConfig:
    provider: str
    model: str
    api_key_configured: bool
    base_url: str
    vision_model: str
    voice_provider: str
    local_model_url: str
    stac_api_url: str

    def public_status(self) -> dict:
        """Return safe non-secret status metadata for the UI badge."""
        has_external = bool(self.provider and self.provider.lower() not in ("none", "local")) and (
            self.api_key_configured or self.provider.lower() == "ollama"
        )
        mode: AIConnectivityStatus = "ai_connected" if has_external else "local_assistant"
        return {
            "status": mode,
            "label": (
                f"AI Connected ({self.provider.upper()} · {self.model})"
                if mode == "ai_connected"
                else "Local Assistant Mode"
            ),
            "provider": self.provider or "local-deterministic",
            "model": self.model or "debriswatch-tool-planner-v1",
            "vision_available": bool(self.vision_model and self.api_key_configured),
            "vision_mode": (
                f"External Vision ({self.vision_model})"
                if (self.vision_model and self.api_key_configured)
                else "Local Metadata & Pixel-Ratio Analysis"
            ),
            "voice_provider": self.voice_provider or "browser-web-speech",
            "stac_endpoint": self.stac_api_url,
            "api_key_configured": self.api_key_configured,
            "paid_calls_disabled_without_config": True,
        }


def load_ai_config() -> AIProviderConfig:
    _load_dotenv_if_present()
    provider = os.environ.get("AI_PROVIDER", "").strip().lower()
    model = os.environ.get("AI_MODEL", "").strip()
    api_key = os.environ.get("AI_API_KEY", "").strip()
    base_url = os.environ.get("AI_BASE_URL", "").strip()
    vision_model = os.environ.get("VISION_MODEL", "").strip()
    voice_provider = os.environ.get("VOICE_PROVIDER", "browser").strip()
    local_url = os.environ.get("LOCAL_MODEL_URL", "").strip()
    stac_url = (
        os.environ.get("COPERNICUS_API_URL", "").strip()
        or "https://earth-search.aws.element84.com/v1/search"
    )
    return AIProviderConfig(
        provider=provider,
        model=model or ("gemini-2.5-flash" if provider == "gemini" else "gpt-4o-mini" if provider == "openai" else ""),
        api_key_configured=bool(api_key),
        base_url=base_url,
        vision_model=vision_model,
        voice_provider=voice_provider,
        local_model_url=local_url,
        stac_api_url=stac_url,
    )


def get_secret_api_key() -> str:
    """Backend-only accessor for the configured API key. Never serialize or log."""
    _load_dotenv_if_present()
    return os.environ.get("AI_API_KEY", "").strip()
