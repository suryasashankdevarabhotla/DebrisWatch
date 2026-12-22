"""FastAPI router for DebrisWatch AI conversational agent, SSE streaming, tools & imagery."""

from __future__ import annotations

import json
from typing import Iterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from .agent import handle_ai_chat
from .config import load_ai_config
from .imagery import analyse_uploaded_image, search_satellite_imagery
from .schemas import (
    AIChatRequest,
    AIChatResponse,
    AIEmergencyInvestigationRequest,
    AIEmergencyInvestigationResponse,
    AIImageAnalysisRequest,
    AIImageAnalysisResponse,
    AIImagerySearchRequest,
    AIImagerySearchResponse,
    AIToolCallRequest,
    AIToolExecutionRecord,
)
from .tools import execute_named_tool, investigate_emergency

ai_router = APIRouter(prefix="/api/v1/ai", tags=["debriswatch-ai"])


@ai_router.get("/status")
def api_ai_status() -> dict:
    return load_ai_config().public_status()


@ai_router.post("/chat", response_model=AIChatResponse)
def api_ai_chat(req: AIChatRequest) -> AIChatResponse:
    return handle_ai_chat(req)


@ai_router.post("/chat/stream")
def api_ai_chat_stream(req: AIChatRequest) -> StreamingResponse:
    """Server-Sent Events streaming wrapper emitting chunked tokens + final structured payload."""
    resp = handle_ai_chat(req)

    def _event_gen() -> Iterator[str]:
        words = resp.reply.split(" ")
        for idx in range(0, len(words), 4):
            piece = " ".join(words[idx : idx + 4])
            if idx > 0:
                piece = " " + piece
            yield f"event: chunk\ndata: {json.dumps({'text': piece})}\n\n"
        yield f"event: complete\ndata: {resp.model_dump_json()}\n\n"

    return StreamingResponse(
        _event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@ai_router.post("/execute-tool", response_model=AIToolExecutionRecord)
def api_ai_execute_tool(req: AIToolCallRequest) -> AIToolExecutionRecord:
    return execute_named_tool(req.tool_name, req.arguments)


@ai_router.post("/imagery/search", response_model=AIImagerySearchResponse)
def api_ai_imagery_search(req: AIImagerySearchRequest) -> AIImagerySearchResponse:
    return search_satellite_imagery(req)


@ai_router.post("/imagery/analyse", response_model=AIImageAnalysisResponse)
def api_ai_imagery_analyse(req: AIImageAnalysisRequest) -> AIImageAnalysisResponse:
    return analyse_uploaded_image(req)


@ai_router.post("/investigate-emergency", response_model=AIEmergencyInvestigationResponse)
def api_ai_investigate_emergency(req: AIEmergencyInvestigationRequest) -> AIEmergencyInvestigationResponse:
    return investigate_emergency(req)
