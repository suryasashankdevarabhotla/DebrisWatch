"""Exercise bounded provider calls without requiring API keys or Internet access."""
import asyncio
import threading
import time

from backend.app.ai import agent, imagery, tools
from backend.app.ai.schemas import AIChatRequest, AIImagerySearchRequest


def test_no_second_model_wait_for_known_catalogue_answer(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "ollama")
    def unexpected(*args):
        raise AssertionError("A simple comparison should not contact the provider")
    monkeypatch.setattr(agent, "_synthesize_with_external_llm", unexpected)
    result = asyncio.run(agent.handle_ai_chat(AIChatRequest(message="Compare ISS and Hubble")))
    assert "25544" in result.reply and "20580" in result.reply


def test_slow_model_keeps_local_tool_result(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "ollama")
    monkeypatch.setattr(agent, "MODEL_SECONDS", .04)
    release = threading.Event()
    def slow(*args):
        release.wait(timeout=3)
        return "late answer"
    monkeypatch.setattr(agent, "_synthesize_with_external_llm", slow)
    async def check():
        try:
            result = await asyncio.wait_for(
                agent.handle_ai_chat(AIChatRequest(message="Explain NORAD 25544")), 2)
            assert "25544" in result.reply and result.status == "local_assistant"
        finally:
            release.set()
    asyncio.run(check())


def test_general_questions_reach_the_configured_model(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "ollama")
    monkeypatch.setattr(agent, "_synthesize_with_external_llm", lambda *a: "A model answer")
    for text in ("Why do stars twinkle?", "Tell me something outside space science"):
        result = asyncio.run(agent.handle_ai_chat(AIChatRequest(message=text)))
        assert result.status == "ai_connected" and result.reply == "A model answer"
        assert not result.commands


def test_request_deadline_has_no_actions_and_no_false_all_clear(monkeypatch):
    monkeypatch.setattr(agent, "CHAT_SECONDS", .025)
    monkeypatch.setattr(agent, "_plan_chat", lambda _: time.sleep(.08))
    result = asyncio.run(agent.handle_ai_chat(AIChatRequest(message="Check collision risk")))
    assert result.provenance_tags == ["unavailable"]
    assert result.status == "provider_error" and not result.commands


def test_imagery_fetches_concurrently_in_source_order(monkeypatch):
    barrier = threading.Barrier(4, timeout=1)
    class FakeClient:
        def __init__(self, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def post(self, url, json):
            barrier.wait()
            class Result:
                status_code = 200
                def json(self): return {"features":[{"id":"test"}]}
            return Result()
    monkeypatch.setattr(imagery.httpx, "Client", FakeClient)
    response = imagery.search_satellite_imagery(AIImagerySearchRequest(location_name="Test", lat_deg=1, lon_deg=2))
    assert [s.sensor.split()[0] for s in response.scenes if s.is_live_fetched] == [
        "Sentinel-2","Sentinel-2","Sentinel-1","Landsat"
    ]


def test_saved_demo_keeps_variants_distinct(monkeypatch):
    def unexpected(*args, **kw):
        raise AssertionError("Fixed demo should use validated saved output")
    monkeypatch.setattr(tools, "simulate_scenario", unexpected)
    a = tools.tool_get_collision_risk_and_simulation("nominal")
    b = tools.tool_get_collision_risk_and_simulation("stale")
    assert a.data_provenance == b.data_provenance == "simulated"
    assert "saved replay" in a.source
    assert a.payload["recommended_option_id"] != b.payload["recommended_option_id"]
