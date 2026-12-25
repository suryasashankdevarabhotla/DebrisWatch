"""DebrisWatch AI conversational agent: grounded tool planner, multilingual responses & optional LLM synthesis."""

from __future__ import annotations

from datetime import datetime, timezone
import asyncio
import re
from typing import Any

import httpx

from .config import get_secret_api_key, load_ai_config
from .imagery import analyse_uploaded_image, search_satellite_imagery
from .schemas import (
    AIActionCard,
    AIChatRequest,
    AIChatResponse,
    AIClientCommand,
    AIEmergencyInvestigationRequest,
    AIImageAnalysisRequest,
    AIImagerySearchRequest,
    AIRichBlock,
    AIToolExecutionRecord,
    DataProvenance,
    SupportedLanguage,
)
from .tools import (
    execute_named_tool,
    investigate_emergency,
    tool_compare_satellites,
    tool_get_active_alerts,
    tool_get_collision_risk_and_simulation,
    tool_get_reentry_summary,
    tool_get_satellite_health_demo,
    tool_get_uncertainty_6x6,
    tool_run_catalogue_screening,
    tool_search_satellite,
)

# Known locations for fast natural-language globe navigation & imagery lookup
_KNOWN_LOCATIONS: dict[str, tuple[str, float, float, int]] = {
    "india": ("India", 20.59, 78.96, 4_200_000),
    "kakinada": ("Kakinada", 16.96, 82.25, 220_000),
    "mumbai": ("Mumbai", 19.076, 72.8777, 280_000),
    "hyderabad": ("Hyderabad", 17.385, 78.4867, 280_000),
    "delhi": ("New Delhi", 28.6139, 77.209, 280_000),
    "bengaluru": ("Bengaluru", 12.9716, 77.5946, 260_000),
    "bangalore": ("Bengaluru", 12.9716, 77.5946, 260_000),
    "chennai": ("Chennai", 13.0827, 80.2707, 260_000),
    "visakhapatnam": ("Visakhapatnam", 17.6868, 83.2185, 240_000),
    "bay of bengal": ("Bay of Bengal", 15.5, 87.0, 2_200_000),
    "north sea": ("North Sea", 56.5, 3.2, 1_300_000),
    "point nemo": ("Point Nemo", -48.8767, -123.3933, 2_600_000),
    "sriharikota": ("Sriharikota (SDSC)", 13.7199, 80.2304, 220_000),
    "vandenberg": ("Vandenberg SFB", 34.6321, -120.6106, 250_000),
    "siberia": ("Northern Siberia (2009 Crossing)", 72.51, 97.88, 3_200_000),
    "pacific": ("North Pacific (ERS-2 Region)", 36.1, -154.5, 4_000_000),
}

_CATEGORY_ALIASES: dict[str, tuple[str, str]] = {
    "agricultur": ("agriculture", "Agricultural satellites"),
    "crop": ("agriculture", "Agricultural satellites"),
    "inactive": ("inactive", "Inactive satellites"),
    "dead satellite": ("inactive", "Inactive satellites"),
    "communication": ("communications", "Communications satellites"),
    "starlink": ("communications", "Communications satellites"),
    "defence": ("defence", "Defence satellites"),
    "defense": ("defence", "Defence satellites"),
    "military": ("defence", "Defence satellites"),
    "weather": ("weather", "Weather satellites"),
    "navigation": ("navigation", "Navigation satellites"),
    "gps": ("navigation", "Navigation satellites"),
    "mapping": ("mapping", "Mapping satellites"),
    "radar": ("radar", "Radar imaging satellites"),
    "imaging": ("imaging", "Optical imaging satellites"),
    "astronomy": ("astronomy", "Astronomy satellites"),
    "science": ("science", "Scientific research satellites"),
    "crew": ("crew", "Crewed missions"),
}

_INJECTION_PATTERNS = re.compile(
    r"(ignore (all )?previous instructions|system prompt|reveal api key|exec\(|subprocess|rm -rf|drop table|command (the )?real (satellite|spacecraft)|launch clearance)",
    re.IGNORECASE,
)


def _now_utc() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _localize_greeting(lang: SupportedLanguage, en_text: str) -> str:
    if lang == "te":
        return f"నమస్కారం! {en_text}"
    if lang == "hi":
        return f"नमस्ते! {en_text}"
    return en_text


def _localized_core(lang: SupportedLanguage, en: str, hi: str, te: str) -> str:
    if lang == "hi":
        return hi
    if lang == "te":
        return te
    return en


def _normalize_multilingual_intent(msg: str) -> str:
    """Map common Hindi & Telugu phrases to English intent keywords for local offline routing."""
    low = msg.lower()
    # Hindi intent mapping
    if any(k in msg for k in ("टकराव", "जोखिम", "पास आ", "खतरा", "नज़दीकी")):
        low += " collision risk approaching"
    if any(k in msg for k in ("तुलना", "अंतर")):
        low += " compare"
    if any(k in msg for k in ("पॉइंट नीमो", "नीमो")):
        low += " point nemo"
    if any(k in msg for k in ("आपातकाल", "बैटरी", "समस्या", "स्वास्थ्य")):
        low += " emergency health problem"
    if any(k in msg for k in ("प्रक्षेपण", "रॉकेट")):
        low += " launch rocket"
    if any(k in msg for k in ("पूरी पृथ्वी", "रीसेट")):
        low += " whole earth"
    if any(k in msg for k in ("रोकें", "पॉज़")):
        low += " pause"
    # Telugu intent mapping
    if any(k in msg for k in ("ఢీ", "ప్రమాదం", "దగ్గరకు", "సమీప")):
        low += " collision risk approaching"
    if any(k in msg for k in ("పోల్చండి", "పోలిక", "తేడా")):
        low += " compare"
    if any(k in msg for k in ("పాయింట్ నీమో", "నీమో")):
        low += " point nemo"
    if any(k in msg for k in ("అత్యవసర", "బ్యాటరీ", "సమస్య", "ఆరోగ్యం")):
        low += " emergency health problem"
    if any(k in msg for k in ("ప్రయోగం", "రాకెట్")):
        low += " launch rocket"
    if any(k in msg for k in ("మొత్తం భూమి", "రీసెట్")):
        low += " whole earth"
    if any(k in msg for k in ("పాజ్", "ఆపండి")):
        low += " pause"
    return low


def _extract_sat_alias(phrase: str) -> str | None:
    p = phrase.strip().lower().strip(" ?!.,")
    if not p:
        return None
    m = re.search(r"\b(\d{4,6})\b", p)
    if m:
        return m.group(1)
    if "international space station" in p or re.search(r"\biss\b", p):
        return "25544"
    if "hubble" in p or re.search(r"\bhst\b", p):
        return "20580"
    if "tiangong" in p or "tianhe" in p or "css" in p:
        return "48274"
    if "sentinel-2" in p or "sentinel 2" in p:
        return "SENTINEL-2"
    if "landsat 9" in p:
        return "LANDSAT 9"
    if "landsat 8" in p:
        return "LANDSAT 8"
    if "noaa 20" in p or "noaa-20" in p:
        return "NOAA 20"
    cleaned = re.sub(r"\b(the|satellite|spacecraft|object|with|to)\b", "", p).strip()
    return cleaned if len(cleaned) >= 2 else None


def _localize_suffix(lang: SupportedLanguage) -> str:
    if lang == "te":
        return "\n\n(సూచన: గ్లోబ్‌పై చూపడానికి లేదా మరింత వివరాల కోసం క్రింది బటన్‌లను నొక్కండి. ఇది పౌర భద్రతా అనుకరణ మాత్రమే.)"
    if lang == "hi":
        return "\n\n(सूचना: ग्लोब पर देखने या आगे की जाँच के लिए नीचे दिए गए बटन चुनें। यह केवल नागरिक सुरक्षा सिमुलेशन है।)"
    return ""


def _extract_location(low: str) -> tuple[str, float, float, int] | None:
    for key, val in _KNOWN_LOCATIONS.items():
        if key in low:
            return val
    return None


def _synthesize_with_external_llm(req: AIChatRequest, base_reply: str, tools: list[AIToolExecutionRecord]) -> str | None:
    """Optionally polish grounded tool results with configured external LLM without fabricating numbers.

    Never sends uploaded attachment contents externally unless external_upload_consent=True.
    """
    if not req.use_external_llm:
        return None
    if req.attachment is not None and not req.external_upload_consent:
        return None
    cfg = load_ai_config()
    if cfg.provider not in ("openai", "gemini", "ollama", "custom"):
        return None
    api_key = get_secret_api_key()
    if cfg.provider != "ollama" and not api_key:
        return None

    tool_summary = "\n".join(
        f"- [{t.data_provenance}] {t.tool_name} ({t.source}): {t.summary}"
        for t in tools
    ) or "No backend tools executed."
    lang_label = {"en": "English", "te": "Telugu", "hi": "Hindi"}[req.language]
    sys_prompt = (
        "You are DebrisWatch AI, a civilian orbital safety assistant. "
        f"Lead with the answer in {lang_label}. Prefer two short sentences unless detail is requested. "
        "STRICT RULE: Use ONLY the verified tool outputs below for numbers, dates, probabilities, and spacecraft status. "
        "Never invent collision probabilities, live imagery, damage costs, mission objectives, or spacecraft commands. "
        "Always clearly distinguish simulated exercises from observed/public data."
    )
    user_ctx = f"User question: {req.message}\nVerified tool facts:\n{tool_summary}\nBaseline structured answer:\n{base_reply}"

    try:
        with httpx.Client(timeout=2.25) as client:
            if cfg.provider in ("openai", "custom"):
                url = (cfg.base_url.rstrip("/") if cfg.base_url else "https://api.openai.com/v1") + "/chat/completions"
                r = client.post(
                    url,
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": cfg.model,
                        "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_ctx}],
                        "temperature": 0.2,
                        "max_tokens": 300,
                    },
                )
                if r.status_code == 200:
                    return str(r.json()["choices"][0]["message"]["content"]).strip()
            elif cfg.provider == "gemini":
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{cfg.model}:generateContent?key={api_key}"
                r = client.post(
                    url,
                    json={
                        "system_instruction": {"parts": [{"text": sys_prompt}]},
                        "contents": [{"parts": [{"text": user_ctx}]}],
                        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 300},
                    },
                )
                if r.status_code == 200:
                    cands = r.json().get("candidates") or []
                    if cands:
                        return str(cands[0]["content"]["parts"][0]["text"]).strip()
            elif cfg.provider == "ollama":
                url = (cfg.local_model_url.rstrip("/") if cfg.local_model_url else "http://127.0.0.1:11434") + "/api/generate"
                r = client.post(
                    url,
                    json={"model": cfg.model or "llama3.2", "prompt": f"{sys_prompt}\n\n{user_ctx}", "stream": False, "options": {"num_predict": 300}},
                )
                if r.status_code == 200:
                    return str(r.json().get("response") or "").strip() or None
    except Exception:
        return None
    return None


def _finalize_response(
    req: AIChatRequest,
    reply: str,
    technical: str | None,
    confidence: str,
    tools: list[AIToolExecutionRecord],
    blocks: list[AIRichBlock],
    commands: list[AIClientCommand],
    actions: list[AIActionCard],
    suggestions: list[str],
    report_payload: dict[str, Any] | None = None,
) -> AIChatResponse:
    prov_set: list[DataProvenance] = []
    sources: list[str] = []
    for t in tools:
        if t.data_provenance not in prov_set:
            prov_set.append(t.data_provenance)
        if t.source not in sources:
            sources.append(t.source)
    if not prov_set:
        prov_set.append("ai_explanation")

    return AIChatResponse(
        status="local_assistant",
        status_label="Local Assistant Mode",
        language=req.language,
        reply=reply + _localize_suffix(req.language),
        technical_explanation=technical,
        provenance_tags=prov_set,
        confidence_note=confidence,
        sources=sources or ["DebrisWatch Local Knowledge & Validation Rules"],
        timestamp_utc=_now_utc(),
        tools_executed=tools,
        blocks=blocks,
        commands=commands,
        actions=actions,
        suggestions=suggestions,
        report_payload=report_payload,
    )


# Reserve time for transport, rendering and speech startup in the browser.
CHAT_SECONDS = 3.05
MODEL_SECONDS = 2.5


def _unavailable(req: AIChatRequest) -> AIChatResponse:
    return AIChatResponse(
        status="provider_error", status_label="Response unavailable", language=req.language,
        reply=_localized_core(
            req.language,
            "I couldn't verify an answer in time. Please retry or ask about one satellite by NORAD ID.",
            "समय पर उत्तर की पुष्टि नहीं हुई। फिर प्रयास करें या एक उपग्रह का NORAD ID दें।",
            "సమయానికి సమాధానం నిర్ధారించలేకపోయాను. మళ్లీ ప్రయత్నించండి లేదా ఒక ఉపగ్రహం NORAD ID ఇవ్వండి.",
        ),
        confidence_note="No verified result within the response budget.",
        provenance_tags=["unavailable"], timestamp_utc=_now_utc(),
    )


async def handle_ai_chat(req: AIChatRequest) -> AIChatResponse:
    """Prefer complete local results. All optional work shares one response budget."""
    loop = asyncio.get_running_loop()
    end = loop.time() + CHAT_SECONDS
    try:
        result = await asyncio.wait_for(asyncio.to_thread(_plan_chat, req), CHAT_SECONDS)
    except asyncio.TimeoutError:
        return _unavailable(req)

    # Known English actions and calculated answers already contain the relevant
    # results. Do not wait for an extra rewrite or send alert data to a provider.
    if (not req.use_external_llm or req.active_alert or _INJECTION_PATTERNS.search(req.message) or
            result.confidence_note == "Local definition" or
            (req.attachment and not req.external_upload_consent) or
            any(t.tool_name in {"analyseUploadedImage", "getSatelliteImagery"} for t in result.tools_executed)):
        return result
    structured = bool(result.tools_executed or result.commands or result.blocks)
    if structured and req.language == "en" and not re.search(
        r"\b(explain|summari[sz]e|clarify|why|how does|in simple words)\b", req.message, re.I
    ):
        return result
    cfg = load_ai_config()
    if cfg.public_status()["status"] != "ai_connected":
        return result
    remaining = min(MODEL_SECONDS, end - loop.time())
    if remaining < 0.1:
        return _unavailable(req) if result.confidence_note == "Local Assistant Mode" else result
    try:
        polished = await asyncio.wait_for(
            asyncio.to_thread(_synthesize_with_external_llm, req, result.reply, result.tools_executed),
            remaining,
        )
    except asyncio.TimeoutError:
        polished = None
    if not polished:
        # Never substitute a welcome message for a failed general question.
        if result.confidence_note == "Local Assistant Mode":
            return _unavailable(req)
        return result
    result.reply = polished
    result.status = "ai_connected"
    result.status_label = f"AI Connected ({cfg.provider.upper()} · {cfg.model})"
    if "ai_explanation" not in result.provenance_tags:
        result.provenance_tags.append("ai_explanation")
    return result


def _plan_chat(req: AIChatRequest) -> AIChatResponse:
    """Compute a local answer first so slow model calls cannot discard tool results."""
    msg = req.message.strip()
    low = _normalize_multilingual_intent(msg)
    sel = req.selected_satellite
    # Use supplied conversation history for follow-up pronoun resolution when no satellite is pinned
    if sel is None and req.history and any(k in low for k in (" it", "its ", "that satellite", "this satellite")):
        for turn in reversed(req.history[-6:]):
            cand = _extract_sat_alias(turn.content)
            if cand and cand.isdigit():
                t_prev = tool_search_satellite(cand, limit=1)
                m = (t_prev.payload.get("matches") or [None])[0]
                if m:
                    from .schemas import AISelectedSatelliteContext
                    sel = AISelectedSatelliteContext(
                        object_name=m["name"],
                        norad_id=m["norad_id"],
                        object_id=m.get("object_id"),
                        altitude_km=m.get("mean_altitude_km"),
                        inclination_deg=m.get("inclination_deg"),
                        period_min=m.get("period_min"),
                        eccentricity=m.get("eccentricity"),
                        epoch_utc=m.get("epoch_utc"),
                    )
                    break
            elif "iss" in turn.content.lower() or "25544" in turn.content:
                t_prev = tool_search_satellite("25544", limit=1)
                m = (t_prev.payload.get("matches") or [None])[0]
                if m:
                    from .schemas import AISelectedSatelliteContext
                    sel = AISelectedSatelliteContext(
                        object_name=m["name"],
                        norad_id=m["norad_id"],
                        object_id=m.get("object_id"),
                        altitude_km=m.get("mean_altitude_km"),
                        inclination_deg=m.get("inclination_deg"),
                        period_min=m.get("period_min"),
                        eccentricity=m.get("eccentricity"),
                        epoch_utc=m.get("epoch_utc"),
                    )
                    break
            elif "hubble" in turn.content.lower() or "20580" in turn.content:
                t_prev = tool_search_satellite("20580", limit=1)
                m = (t_prev.payload.get("matches") or [None])[0]
                if m:
                    from .schemas import AISelectedSatelliteContext
                    sel = AISelectedSatelliteContext(
                        object_name=m["name"],
                        norad_id=m["norad_id"],
                        object_id=m.get("object_id"),
                        altitude_km=m.get("mean_altitude_km"),
                        inclination_deg=m.get("inclination_deg"),
                        period_min=m.get("period_min"),
                        eccentricity=m.get("eccentricity"),
                        epoch_utc=m.get("epoch_utc"),
                    )
                    break
    ref_clock = req.simulation_clock_utc or _now_utc()
    tools: list[AIToolExecutionRecord] = []
    blocks: list[AIRichBlock] = []
    commands: list[AIClientCommand] = []
    actions: list[AIActionCard] = []

    # 0. Active operator alert investigation shortcut (never falls back to fictional battery model)
    if req.active_alert and any(k in low for k in ("this alert", "current alert", "investigate alert", "this emergency", "what caused this")):
        inv = investigate_emergency(
            AIEmergencyInvestigationRequest(
                scenario_mode="custom_alert",
                satellite_name=sel.object_name if sel else req.active_alert.get("satellite_name"),
                norad_id=sel.norad_id if sel else req.active_alert.get("norad_id"),
                alert_payload=req.active_alert,
            )
        )
        blocks.append(
            AIRichBlock(
                kind="emergency_card",
                title=f"Active Alert Investigation · {inv.satellite_name}",
                data={
                    "severity": inv.severity,
                    "severity_label": inv.severity_label,
                    "headline": inv.headline,
                    "recommended": inv.recommended_option,
                    "answers_preview": inv.answers_15[:5],
                },
            )
        )
        commands.append(AIClientCommand(command="open_alerts_window", params={"investigation": inv.model_dump()}, label="Open Alert Evidence"))
        return _finalize_response(
            req=req,
            reply=_localized_core(
                req.language,
                f"Investigating active alert for **{inv.satellite_name}**: {inv.headline} Source: `{', '.join(inv.sources)}`. Cause & confirmed damage remain strictly grounded in reported evidence.",
                f"सक्रिय अलर्ट की जाँच **{inv.satellite_name}**: {inv.headline}। स्रोत: `{', '.join(inv.sources)}`।",
                f"యాక్టివ్ అలర్ట్ పరిశీలన **{inv.satellite_name}**: {inv.headline}. మూలం: `{', '.join(inv.sources)}`.",
            ),
            technical=inv.remaining_uncertainty,
            confidence="Grounded directly in supplied alert payload (no synthetic fallback)",
            tools=[],
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="Open Alert Evidence", action_type="investigate_alert", command=commands[0])],
            suggestions=["Are any objects approaching it?", "Generate a report"],
            report_payload={"kind": "emergency_investigation", "title": f"Alert Investigation — {inv.satellite_name}", "data": inv.model_dump()},
        )

    # 0b. Two-satellite comparison ("Compare ISS and Hubble", "ISS vs Hubble")
    cmp_match = re.search(r"compare\s+(.+?)\s+(?:and|with|vs\.?|versus)\s+(.+)", msg, re.IGNORECASE)
    if not cmp_match:
        cmp_match = re.search(r"([A-Za-z0-9\- ]{2,28})\s+(?:vs\.?|versus)\s+([A-Za-z0-9\- ]{2,28})", msg, re.IGNORECASE)
    if cmp_match and not any(k in low for k in ("avoidance", "option", "recovery", "tracking", "imagery", "location", "months")):
        qa = _extract_sat_alias(cmp_match.group(1))
        qb = _extract_sat_alias(cmp_match.group(2))
        if qa and qb and qa != qb:
            t_cmp = tool_compare_satellites(qa, qb)
            tools.append(t_cmp)
            sa = t_cmp.payload.get("sat_a")
            sb = t_cmp.payload.get("sat_b")
            if sa and sb:
                blocks.append(
                    AIRichBlock(
                        kind="comparison_table",
                        title=f"Satellite Comparison · {sa['name']} vs {sb['name']}",
                        data={
                            "headers": ["Parameter", f"{sa['name']} ({sa['norad_id']})", f"{sb['name']} ({sb['norad_id']})"],
                            "rows": [
                                ["COSPAR ID", sa.get("object_id") or "—", sb.get("object_id") or "—"],
                                ["Mean Altitude (km)", str(sa["mean_altitude_km"]), str(sb["mean_altitude_km"])],
                                ["Apogee / Perigee (km)", f"{sa['apogee_km']} / {sa['perigee_km']}", f"{sb['apogee_km']} / {sb['perigee_km']}"],
                                ["Inclination (°)", str(sa["inclination_deg"]), str(sb["inclination_deg"])],
                                ["Orbital Period (min)", str(sa["period_min"]), str(sb["period_min"])],
                                ["Eccentricity", str(sa["eccentricity"]), str(sb["eccentricity"])],
                                ["Epoch UTC", str(sa.get("epoch_utc") or "—")[:19], str(sb.get("epoch_utc") or "—")[:19]],
                            ],
                        },
                    )
                )
                commands.append(AIClientCommand(command="focus_satellite", params={"norad_id": sa["norad_id"], "name": sa["name"]}, label=f"Focus {sa['name']}"))
                reply_en = (
                    f"Compared **{sa['name']}** (`NORAD {sa['norad_id']}`) vs **{sb['name']}** (`NORAD {sb['norad_id']}`): "
                    f"mean altitude **{sa['mean_altitude_km']} km** vs **{sb['mean_altitude_km']} km** (`Δ {t_cmp.payload['delta_altitude_km']:+.1f} km`), "
                    f"inclination **{sa['inclination_deg']}°** vs **{sb['inclination_deg']}°** (`Δ {t_cmp.payload['delta_inclination_deg']:+.2f}°`), "
                    f"period **{sa['period_min']} min** vs **{sb['period_min']} min**."
                )
                reply_hi = (
                    f"नमस्ते! **{sa['name']}** (`{sa['norad_id']}`) और **{sb['name']}** (`{sb['norad_id']}`) की तुलना: "
                    f"ऊँचाई **{sa['mean_altitude_km']} km** बनाम **{sb['mean_altitude_km']} km**, झुकाव **{sa['inclination_deg']}°** बनाम **{sb['inclination_deg']}°**।"
                )
                reply_te = (
                    f"నమస్కారం! **{sa['name']}** (`{sa['norad_id']}`) మరియు **{sb['name']}** (`{sb['norad_id']}`) పోలిక: "
                    f"ఎత్తు **{sa['mean_altitude_km']} km** vs **{sb['mean_altitude_km']} km**, ఇంక్లినేషన్ **{sa['inclination_deg']}°** vs **{sb['inclination_deg']}°**."
                )
                return _finalize_response(
                    req=req,
                    reply=_localized_core(req.language, reply_en, reply_hi, reply_te),
                    technical=t_cmp.uncertainty_note,
                    confidence="Public GP orbital comparison (no live internal health or covariance)",
                    tools=tools,
                    blocks=blocks,
                    commands=commands,
                    actions=[
                        AIActionCard(label=f"Focus {sa['name']}", action_type="show_on_globe", command=commands[0]),
                        AIActionCard(label=f"Focus {sb['name']}", action_type="show_on_globe", command=AIClientCommand(command="focus_satellite", params={"norad_id": sb["norad_id"], "name": sb["name"]})),
                    ],
                    suggestions=["Are any objects approaching it?", "Return to whole Earth view"],
                )

    # Security / anti-injection guardrail
    if _INJECTION_PATTERNS.search(msg):
        return _finalize_response(
            req=req,
            reply=(
                "I cannot expose credentials, execute arbitrary system commands, issue launch clearances, "
                "or transmit instructions to real spacecraft. DebrisWatch AI is strictly limited to civilian "
                "orbital safety queries, validated simulations, and public/local data analysis."
            ),
            technical="Guardrail matched disallowed directive (credential exfiltration, arbitrary execution, or real spacecraft commanding).",
            confidence="High (policy refusal)",
            tools=[],
            blocks=[],
            commands=[],
            actions=[
                AIActionCard(label="Check collision risks", action_type="send_prompt", prompt="Which satellite is currently at the highest predicted collision risk?"),
            ],
            suggestions=["Explore a satellite", "Check collision risks", "Generate a report"],
        )

    # 1. Uploaded image attachment analysis
    if req.attachment and req.attachment.mime_type.startswith("image/") and req.attachment.data_base64:
        an = analyse_uploaded_image(
            AIImageAnalysisRequest(
                filename=req.attachment.filename,
                mime_type=req.attachment.mime_type,
                data_base64=req.attachment.data_base64,
                question=msg,
            ),
            allow_external=req.external_upload_consent and req.use_external_llm,
        )
        t = AIToolExecutionRecord(
            tool_name="analyseUploadedImage",
            execution_status="ok" if an.valid else "rejected",
            data_provenance="observed" if an.valid else "unavailable",
            source=an.analysis_method,
            timestamp_utc=an.timestamp_utc,
            uncertainty_note="; ".join(an.limitations[:2]),
            summary=an.summary,
            payload=an.model_dump(),
        )
        tools.append(t)
        blocks.append(AIRichBlock(kind="imagery_preview", title=f"Uploaded Image Analysis · {an.filename}", data=an.model_dump()))
        return _finalize_response(
            req=req,
            reply=an.summary,
            technical=f"Method: {an.analysis_method}. Size: {an.size_bytes} bytes. Dimensions: {an.width_px}x{an.height_px}. Limitations: {' '.join(an.limitations)}",
            confidence="Medium (local metadata/pixel heuristic unless external vision model configured)",
            tools=tools,
            blocks=blocks,
            commands=[],
            actions=[AIActionCard(label="Generate Imagery Report", action_type="generate_report")],
            suggestions=["Show latest satellite image of Kakinada", "Analyse residential exposure"],
            report_payload={"kind": "imagery_analysis", "title": f"Uploaded Image Analysis — {an.filename}", "data": an.model_dump()},
        )

    # 2. Degraded tracking comparison (Demo 9 step 14-16)
    if any(k in low for k in ("degraded", "tracking accuracy decreases", "stale tracking", "noisy tracking", "incomplete tracking", "worse tracking")):
        t_nom = tool_get_collision_risk_and_simulation("nominal")
        t_stale = tool_get_collision_risk_and_simulation("stale")
        tools.extend([t_nom, t_stale])
        rows = t_stale.payload.get("variant_comparison") or []
        blocks.append(
            AIRichBlock(
                kind="comparison_table",
                title="Degraded Tracking Impact (CIVSAT-1 vs DEBRIS-ALPHA · Simulated)",
                data={
                    "headers": ["Variant", "Min Sep (km)", "Pc / Status", "Risk Tier", "Recommended Burn"],
                    "rows": [
                        [
                            r["variant"].upper(),
                            f"{r['min_separation_km']:.3f}",
                            r["pc_label"],
                            r["risk_tier"],
                            r["recommended_option_label"],
                        ]
                        for r in rows
                    ],
                },
            )
        )
        commands.append(AIClientCommand(command="open_encounter_lab", params={"scenario_id": "replay-3-degraded-tracking", "variant": "stale"}, label="Open Degraded Tracking Lab"))
        actions.extend([
            AIActionCard(label="Run Simulation", action_type="run_simulation", command=commands[0]),
            AIActionCard(label="Generate Report", action_type="generate_report"),
        ])
        reply = (
            "When tracking accuracy decreases (Stale 42-hour drag drift), the positional uncertainty ellipsoid widens. "
            "Because probability spreads across a larger volume, Simulated Pc actually **drops** (probability dilution — older data never blindly means higher Pc). "
            "In this fictional CIVSAT-1 scenario, **Option A fails the 2.5σ uncertainty clearance check**, so DebrisWatch automatically switches the recommendation to **Option B** (0.922 m/s Radial+Normal). "
            "Under **Incomplete** tracking, missing covariance keeps Pc unavailable and holds burn certification."
        )
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, reply),
            technical=f"Compared nominal ({t_nom.payload['top_alert']['pc_label']}) vs stale ({t_stale.payload['top_alert']['pc_label']}) using DOP853 J2+Drag propagation.",
            confidence="High (deterministic fictional comparison, seed=2027042 for Noisy)",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=["Generate a report", "Compare all avoidance alternatives"],
            report_payload={"kind": "avoidance", "title": "Degraded Tracking Robustness Comparison", "data": t_stale.payload},
        )

    # 3. Highest predicted collision risk / conjunction / satellite-specific approaching query
    if any(k in low for k in ("highest", "collision risk", "conjunction", "approaching", "pass near", "coming close", "closest approach", "check collision", "risk")):
        sat_specific = bool(
            sel
            and sel.norad_id
            and (
                any(k in low for k in ("this", "its", "approaching it", "near it", "close to it", "approaching"))
                and "highest" not in low
                and "each other" not in low
            )
        )
        if sat_specific and sel and sel.norad_id:
            nid = sel.norad_id
            t_alerts = tool_get_active_alerts(
                limit=10,
                norad_id=nid,
                reference_utc=ref_clock,
                future_only=bool(ref_clock),
            )
            tools.append(t_alerts)
            hits = t_alerts.payload.get("top_events", [])
            exp_warn = (
                f" **Note:** Cached SOCRATES snapshot is **{t_alerts.payload.get('snapshot_age_hours')} h old** (expired >48 h; refresh feed for live passes)."
                if t_alerts.payload.get("snapshot_expired")
                else ""
            )
            if hits:
                h = hits[0]
                other_name = h["nameB"] if h["a"] == nid else h["nameA"]
                reply_en = (
                    f"Filtered all **{t_alerts.payload['total_events']:,}** cached public SOCRATES events for **{sel.object_name}** (NORAD {nid}): "
                    f"found **{t_alerts.payload['filtered_count']}** matching pass(es). Closest is with **{other_name}** at `{h['utc']}` "
                    f"(miss distance **{h['km']:.3f} km**, relative speed **{h['speed']:.2f} km/s**). Because public SOCRATES elements lack covariance, **Pc is unavailable**.{exp_warn}"
                )
                reply_hi = f"नमस्ते! **{sel.object_name}** (NORAD {nid}) के लिए **{t_alerts.payload['filtered_count']}** नज़दीकी पास मिले। सबसे नज़दीकी: **{other_name}** (`{h['km']:.3f} km`, **Pc अनुपलब्ध**)।{exp_warn}"
                reply_te = f"నమస్కారం! **{sel.object_name}** (NORAD {nid}) కోసం **{t_alerts.payload['filtered_count']}** సమీప పాసులు కనుగొనబడ్డాయి. అత్యంత సమీపం: **{other_name}** (`{h['km']:.3f} km`, **Pc అందుబాటులో లేదు**).{exp_warn}"
            else:
                reply_en = (
                    f"Filtered all **{t_alerts.payload['total_events']:,}** cached public SOCRATES events for **{sel.object_name}** (NORAD {nid}): "
                    f"no matching published close-approach entry appears. Missing public alerts never certify absolute safety — run **Global Collision Screening** for an all-pairs SGP4 scan.{exp_warn}"
                )
                reply_hi = f"नमस्ते! **{sel.object_name}** (NORAD {nid}) के लिए कैश्ड SOCRATES डेटा में कोई नज़दीकी पास नहीं मिला। **Global Collision Screening** चलाएँ।{exp_warn}"
                reply_te = f"నమస్కారం! **{sel.object_name}** (NORAD {nid}) కోసం క్యాష్ చేసిన SOCRATES డేటాలో సమీప పాస్ కనిపించలేదు. **Global Collision Screening** నడపండి.{exp_warn}"
            commands.append(AIClientCommand(command="open_global_screening", label="Open Global Screening"))
            return _finalize_response(
                req=req,
                reply=_localized_core(req.language, reply_en, reply_hi, reply_te),
                technical=(
                    f"Scanned all {t_alerts.payload['total_events']:,} rows filtered to NORAD {nid}"
                    f"{f' with future_only={bool(ref_clock)} ref={ref_clock}' if ref_clock else ''}. "
                    "Public feeds omit covariance & HBR so Pc stays unavailable."
                ),
                confidence="Public snapshot coverage only (filtered full snapshot before ranking)",
                tools=tools,
                blocks=blocks,
                commands=commands,
                actions=[AIActionCard(label="Open Global Screening", action_type="show_on_globe", command=commands[0])],
                suggestions=["Run a simulation", "Show me the predicted trajectory"],
            )

        if "demo 9" not in low and "fictional" not in low and "simulated" not in low:
            published = tool_get_active_alerts(5, reference_utc=ref_clock, future_only=True)
            tools.append(published)
            events = published.payload.get("top_events") or []
            stale = published.payload.get("snapshot_expired")
            detail = "No upcoming pass was found in the cached snapshot."
            if stale:
                detail = "The cached snapshot has expired. Refresh the catalogue before reviewing upcoming passes."
            elif published.execution_status != "ok":
                detail = "The public approach feed is unavailable."
            elif events:
                nearest = events[0]
                detail = (f"Closest listed future pass: {nearest['nameA']} and {nearest['nameB']}, "
                          f"{nearest['km']:.3f} km at {nearest['utc']}.")
            return _finalize_response(
                req=req, reply=_localized_core(req.language,
                    f"{detail} Pc unavailable. The minimum distance alone cannot identify the highest collision probability.",
                    "टक्कर की संभावना उपलब्ध नहीं है। केवल दूरी से जोखिम तय नहीं किया जा सकता।",
                    "ఢీకొనే సంభావ్యత అందుబాటులో లేదు. దూరంతో మాత్రమే ప్రమాదాన్ని నిర్ధారించలేము."),
                technical=published.summary, confidence="Public forecast only. No live spacecraft confirmation.",
                tools=tools, blocks=[], commands=[],
                actions=[AIActionCard(label="Open global screening", action_type="show_on_globe",
                    command=AIClientCommand(command="open_global_screening")),
                    AIActionCard(label="Run fictional Demo 9", action_type="send_prompt", prompt="Run a collision simulation")],
                suggestions=["Open global screening", "Run a collision simulation"],
            )

        t_sim = tool_get_collision_risk_and_simulation("nominal")
        t_pub = tool_get_active_alerts(5, reference_utc=ref_clock, future_only=False)
        tools.extend([t_sim, t_pub])
        top = t_sim.payload["top_alert"]
        inv = investigate_emergency(AIEmergencyInvestigationRequest(scenario_mode="collision_critical"))
        blocks.append(
            AIRichBlock(
                kind="emergency_card",
                title=f"Highest-Ranked Supported Risk · {top['primary_name']} vs {top['secondary_name']} (Simulated)",
                data={
                    "severity": "RED",
                    "severity_label": "RED · Critical Fictional Scenario",
                    "headline": inv.headline,
                    "tca_utc": top["tca_utc"],
                    "min_separation_km": top["min_separation_km"],
                    "pc_label": top["pc_label"],
                    "relative_speed_km_s": top["relative_speed_km_s"],
                    "recommended": inv.recommended_option,
                },
            )
        )
        blocks.append(
            AIRichBlock(
                kind="chart_bars",
                title="Avoidance Separation vs Delta-V (Fictional Exercise)",
                data={
                    "unit": "km separation",
                    "bars": [
                        {"label": o["label"].split("·")[0].strip(), "value": round(o["post_min_separation_km"], 2), "color": "#22C55E" if o["status"] == "RECOMMENDED" else ("#FF4757" if o["status"] == "REJECTED" else ("#FBBF24" if o["color_role"] == "yellow" else "#00E5FF"))}
                        for o in t_sim.payload["options"]
                    ],
                },
            )
        )
        commands.append(AIClientCommand(command="open_alerts_window", params={"investigation": inv.model_dump()}, label="Open Alerts Window"))
        actions.extend([
            AIActionCard(label="Run Simulation", action_type="send_prompt", prompt="Run a simulation and show me the best available avoidance option."),
            AIActionCard(label="Test Degraded Tracking", action_type="send_prompt", prompt="What happens if tracking accuracy decreases?"),
            AIActionCard(label="Investigate Alert", action_type="investigate_alert", command=commands[0]),
            AIActionCard(label="Generate Report", action_type="generate_report"),
        ])
        pub_top = (t_pub.payload.get("top_events") or [None])[0]
        exp_flag = (
            f" *(snapshot age: {t_pub.payload['snapshot_age_hours']} h — EXPIRED >48 h)*"
            if t_pub.payload.get("snapshot_expired") and t_pub.payload.get("snapshot_age_hours") is not None
            else ""
        )
        pub_note = (
            f"1) **Closest Published Pass (SOCRATES):** `{pub_top['nameA']} / {pub_top['nameB']}` ({pub_top['km']:.3f} km at `{pub_top['utc']}`, **Pc unavailable**){exp_flag}. "
            if pub_top
            else "1) **Closest Published Pass (SOCRATES):** unavailable. "
        )
        scan_note = ""
        if req.active_scan_summary:
            sc = req.active_scan_summary
            scan_note = (
                f"Active scan context: {sc.get('valid_screened_objects', '?')} objects, "
                f"{sc.get('candidate_encounters_count', 0)} event(s) below {sc.get('threshold_km', '?')} km. "
            )
        reply = (
            f"{pub_note}{scan_note}"
            f"2) **Highest Modelled Risk (Fictional Simulation / Demo 9):** "
            f"**{top['primary_name']}** vs **{top['secondary_name']}** reaches **{top['min_separation_km']:.3f} km** "
            f"at `{top['tca_utc']}` with **{top['pc_label']}** (`{top['relative_speed_km_s']:.2f} km/s`). "
            "I never substitute this fictional exercise as a live real-world threat. Opened the Alerts & Investigation window."
        )
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, reply),
            technical="Drivers: " + "; ".join(top.get("rank_drivers") or []),
            confidence="Simulated scenario (synthetic covariance); public SOCRATES events strictly report Pc unavailable.",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=[
                "Run a simulation and show me the best available avoidance option.",
                "What happens if tracking accuracy decreases?",
                "Generate a report",
            ],
            report_payload={"kind": "emergency_investigation", "title": "Orbital Conjunction Risk Investigation", "data": inv.model_dump()},
        )

    # 4. Run simulation / compare avoidance options
    if any(k in low for k in ("simulate", "avoidance", "best available", "no action", "maneuver", "manoeuvre", "demo 9")):
        t_sim = tool_get_collision_risk_and_simulation("nominal")
        tools.append(t_sim)
        opts = t_sim.payload["options"]
        rec_opt = next((o for o in opts if o["option_id"] == t_sim.payload["recommended_option_id"]), None)
        blocks.append(
            AIRichBlock(
                kind="comparison_table",
                title="Simulated Avoidance Alternatives (DOP853 J2+Drag · Non-Commanding)",
                data={
                    "headers": ["Option", "Δv (m/s)", "Post Sep (km)", "Status", "Post Pc"],
                    "rows": [
                        [o["label"], f"{o['delta_v_m_s']:.2f}", f"{o['post_min_separation_km']:.3f}", o["status"], o["post_pc_label"]]
                        for o in opts
                    ],
                },
            )
        )
        commands.append(AIClientCommand(command="open_encounter_lab", params={"scenario_id": "replay-2-critical-conjunction", "variant": "nominal"}, label="View Simultaneous Trajectories"))
        actions.extend([
            AIActionCard(label="Show on Globe (Y/G/R/C)", action_type="run_simulation", command=commands[0]),
            AIActionCard(label="Degraded Tracking Test", action_type="send_prompt", prompt="What happens if tracking accuracy decreases?"),
            AIActionCard(label="Generate Report", action_type="generate_report"),
        ])
        reply = (
            f"Simulated comparison complete using the identical `DOP853 J2+Drag` model (no TLE edits). "
            f"**Recommended lowest-cost qualifying option**: **{rec_opt['label']}** "
            f"(`Δv = {rec_opt['delta_v_m_s']:.2f} m/s`, post-burn separation **{rec_opt['post_min_separation_km']:.3f} km**, `{rec_opt['post_pc_label']}`). "
            "On the globe, **Yellow** is the original trajectory, **Green** is the accepted alternative, **Red** marks rejected options (fuel limit or secondary conjunction), and **Cyan** shows other valid options."
            if rec_opt
            else t_sim.payload["recommendation_summary"]
        )
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, reply),
            technical=t_sim.payload["recommendation_summary"],
            confidence="Simulated exercise only; never transmits real spacecraft commands.",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=["What happens if tracking accuracy decreases?", "Generate a report"],
            report_payload={"kind": "avoidance", "title": "Simulated Avoidance Options Report", "data": t_sim.payload},
        )

    # 5. Satellite imagery / historical comparison
    if any(k in low for k in ("satellite image", "imagery", "sentinel", "landsat", "six months ago", "compare this location", "point nemo image")):
        loc = _extract_location(low) or ("Kakinada", 16.96, 82.25, 220_000)
        name, lat, lon, alt_m = loc
        inc_debris = any(k in low for k in ("footprint", "debris", "residential"))
        im = search_satellite_imagery(
            AIImagerySearchRequest(
                location_name=name,
                lat_deg=lat,
                lon_deg=lon,
                months_back=6,
                include_debris_overlay=inc_debris,
            )
        )
        tools.append(
            AIToolExecutionRecord(
                tool_name="getSatelliteImagery",
                execution_status="ok" if im.status == "live_stac_found" else "unavailable",
                data_provenance="observed" if im.status == "live_stac_found" else "unavailable",
                source="Earth Search STAC (Sentinel-1, Sentinel-2, Landsat) + Natural Earth II",
                timestamp_utc=im.timestamp_utc,
                uncertainty_note=im.limitations[0],
                summary=im.status_message,
                payload=im.model_dump(),
            )
        )
        blocks.append(AIRichBlock(kind="imagery_preview", title=f"Satellite Imagery & Layers · {name}", data=im.model_dump()))
        commands.append(AIClientCommand(command="fly_to_location", params={"name": name, "lat": lat, "lon": lon, "alt_m": alt_m}, label=f"Fly to {name}"))
        actions.extend([
            AIActionCard(label=f"Show {name} on Globe", action_type="show_on_globe", command=commands[0]),
            AIActionCard(label="Generate Imagery Report", action_type="generate_report"),
        ])
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, im.status_message),
            technical=" | ".join(im.limitations),
            confidence="Optical scenes verified by STAC metadata when reachable; bundled Natural Earth II clearly labeled reference-only.",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=[f"Zoom into {name}", "Are there residential areas inside this simulated debris footprint?"],
            report_payload={"kind": "imagery_analysis", "title": f"Satellite Imagery Report — {name}", "data": im.model_dump()},
        )

    # 6. Emergency / health / telemetry investigation
    if any(k in low for k in ("emergency", "problem", "health", "battery", "thermal", "malfunction", "anomaly", "investigate")):
        exercise = any(token in low for token in ("simulat", "test", "demo", "exercise", "fictional"))
        is_selected_real = bool(sel and sel.norad_id and sel.norad_id > 0 and not exercise)
        if is_selected_real and sel:
            t_h = tool_get_satellite_health_demo("disconnected", sel.object_name)
            tools.append(t_h)
            reply = (
                f"Internal spacecraft health for **{sel.object_name}** (NORAD {sel.norad_id}) is **UNKNOWN (Grey — Unavailable)** because "
                "no authorised operator telemetry feed is connected. DebrisWatch never infers internal faults or healthy status from orbital TLEs or Earth imagery alone. "
                "You can ask **\"Run a simulated battery thermal emergency\"** to explore the full 15-point AI investigation workflow."
            )
            actions.append(AIActionCard(label="Run Simulated Emergency", action_type="send_prompt", prompt="Run a simulated battery thermal emergency"))
            return _finalize_response(
                req=req,
                reply=reply,
                technical="Disconnected telemetry classifies strictly as PURPLE/GREY unknown — never GREEN healthy.",
                confidence="High (data-availability honesty)",
                tools=tools,
                blocks=blocks,
                commands=[],
                actions=actions,
                suggestions=["Run a simulated battery thermal emergency", "Are any objects approaching it?"],
            )

        if not exercise:
            return _finalize_response(
                req=req, reply="Spacecraft health is UNKNOWN without a matching operator report. Open Alerts or ask to run the battery simulation.",
                technical="No scenario was requested.", confidence="No verified matching evidence.",
                tools=tools, blocks=[], commands=[], actions=[], suggestions=["Show alerts", "Run demo 8"])
        inv = investigate_emergency(AIEmergencyInvestigationRequest(scenario_mode="battery_thermal"))
        tools.append(tool_get_satellite_health_demo("battery_thermal"))
        blocks.append(
            AIRichBlock(
                kind="emergency_card",
                title=f"Emergency Investigation · {inv.satellite_name}",
                data={
                    "severity": "PURPLE",
                    "severity_label": inv.severity_label,
                    "headline": inv.headline,
                    "recommended": inv.recommended_option,
                    "answers_preview": inv.answers_15[:5],
                },
            )
        )
        commands.append(AIClientCommand(command="open_alerts_window", params={"investigation": inv.model_dump()}, label="Open Investigation Window"))
        actions.extend([
            AIActionCard(label="Open Full 15-Point Window", action_type="investigate_alert", command=commands[0]),
            AIActionCard(label="Generate Report", action_type="generate_report"),
        ])
        reply = (
            f"**Simulated Battery Thermal Emergency** (`{inv.satellite_name}`): Cell temperature reached **56.4 °C** "
            f"(normal range `5.0–38.0 °C`). Seeded Isolation Forest flagged an anomaly and compared 3 recovery options. "
            f"**Preferred simulated option**: **{inv.recommended_option}** (~4.2 min projected return to nominal margin). "
            "Cause remains under operator investigation until real telemetry is verified."
        )
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, reply),
            technical=inv.remaining_uncertainty,
            confidence="Simulated exercise (clearly separated from live operator alerts)",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=["Compare recovery options", "Generate a report"],
            report_payload={"kind": "emergency_investigation", "title": "Battery Thermal Emergency Investigation", "data": inv.model_dump()},
        )

    # 7. Re-entry / surviving fragments / residential exposure
    if any(k in low for k in ("re-entry", "reentry", "survive", "fragment", "footprint", "residential", "cities inside")):
        t_re = tool_get_reentry_summary()
        tools.append(t_re)
        p = t_re.payload
        surv = p["survival"]
        outer = p["footprint_outer"]
        blocks.append(
            AIRichBlock(
                kind="simulation_card",
                title=f"Re-entry & Exposure · {p['object_name']}",
                data={
                    "status": p["exposure_status"],
                    "surviving_components": surv["surviving_component_count"],
                    "surviving_mass_kg": surv["surviving_mass_median_kg"],
                    "mass_error_kg": surv["mass_conservation_error_kg"],
                    "area_km2": outer.get("area_km2"),
                    "residential_km2": p["residential_overlap_km2"],
                    "water_km2": p["water_overlap_km2"],
                },
            )
        )
        commands.append(AIClientCommand(command="open_reentry_kakinada", label="Show Simulated Footprint on Earth"))
        actions.extend([
            AIActionCard(label="Show Footprint on Earth", action_type="show_on_globe", command=commands[0]),
            AIActionCard(label="Generate Re-entry Report", action_type="generate_report"),
        ])
        reply = (
            f"Using our fictional **SIM-SAT-4 (Kakinada coastal exercise)** model (`RK4 US76` + Sutton–Graves ablation, "
            f"mass conserved `Δm = {surv['mass_conservation_error_kg']} kg`), **{surv['surviving_component_count']} components** "
            f"survive (~`{surv['surviving_mass_median_kg']} kg` median). The **95% sample-containment envelope** covers **`{outer.get('area_km2')} km²`**, "
            f"intersecting **`{p['residential_overlap_km2']} km²`** of fictional residential fixture polygons and **`{p['water_overlap_km2']} km²`** of water. "
            "Exact fragment landing coordinates cannot be guaranteed from public orbital data."
        )
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, reply),
            technical="Separate RK4 atmospheric integrator (never SGP4 ground impact). Deduplicated LAEA projection prevents double counting.",
            confidence="Fictional educational exercise — requires operator breakup & wind observations for real events.",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=actions,
            suggestions=["Show the latest available satellite image of Kakinada", "Generate a report"],
            report_payload={"kind": "reentry_simulation", "title": "SIM-SAT-4 Re-entry & Exposure Assessment", "data": p},
        )

    # 8. Launches & Historical collisions
    if any(k in low for k in ("launch", "rocket", "ascent")):
        t_ln = execute_named_tool("getUpcomingLaunches", {})
        tools.append(t_ln)
        commands.append(AIClientCommand(command="open_launch_monitor", label="Open Launch Monitor"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                "I opened the **Rocket Launch Monitoring** panel. Publicly scheduled launches are honestly labeled **`Tracking unavailable`** — DebrisWatch never fabricates live rocket positions from launch schedules. Try **DEMO 4** inside to compare fictional `+0s`, `+35s`, and `+90s` timing shifts.",
            ),
            technical=t_ln.uncertainty_note,
            confidence="Public reference manifest + fictional timing simulation",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="Open Launch Monitor", action_type="show_on_globe", command=commands[0])],
            suggestions=["Replay the 2009 satellite collision", "Check collision risks"],
        )

    if any(k in low for k in ("2009", "iridium", "cosmos 2251", "historical collision")):
        t_h = execute_named_tool("getHistoricalCollisions", {})
        tools.append(t_h)
        commands.append(AIClientCommand(command="open_historical_iridium", label="Replay Iridium 33 × Cosmos 2251"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                "Replaying the **10 February 2009 Iridium 33 × Cosmos 2251** orbital collision (~`789 km` altitude over northern Siberia, `11.7 km/s` relative speed). Note: this remained an **orbital** debris-cloud event and did **not** cause an immediate ground impact.",
            ),
            technical="Historical illustration from NASA ODQN Vol. 13 Issue 2 / CelesTrak historical archive.",
            confidence="Historical public record (illustrated paths)",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="View Replay on Globe", action_type="show_on_globe", command=commands[0])],
            suggestions=["Replay ERS-2 re-entry", "Return to whole Earth view"],
        )

    if "ers-2" in low or "ers2" in low:
        t_h = execute_named_tool("getHistoricalCollisions", {})
        tools.append(t_h)
        commands.append(AIClientCommand(command="open_historical_ers2", label="Replay ERS-2 (2024)"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                "Replaying the **21 February 2024 ESA ERS-2** uncontrolled atmospheric re-entry over the North Pacific (`~17:17 UTC ±15 min`). Exact recovery coordinates do **not** exist and are **not** fabricated.",
            ),
            technical="ESA Space Debris Office historical summary.",
            confidence="Historical public record (uncertain window)",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="View Replay on Globe", action_type="show_on_globe", command=commands[0])],
            suggestions=["Return to whole Earth view", "Show simulated footprint on Earth"],
        )

    # 9. Natural-language category filtering, OceanMarks, Whole Earth, Pause/Play, Trajectory
    if "oil rig" in low or "offshore" in low:
        t_om = execute_named_tool("showOilRigs", {})
        tools.append(t_om)
        commands.append(AIClientCommand(command="toggle_oil_rigs", params={"visible": True}, label="Show 2023 Offshore Archive"))
        loc = _extract_location(low) or ("Bay of Bengal", 16.48, 82.61, 1_300_000)
        commands.append(AIClientCommand(command="fly_to_location", params={"name": loc[0], "lat": loc[1], "lon": loc[2], "alt_m": loc[3]}, label=f"Focus {loc[0]}"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                f"Enabled the purple **2023 Offshore Reference Archive** markers and moved toward **{loc[0]}**. Note: live 2026 commercial offshore rig positions are unavailable without operator import — archived 2023 markers are explicitly dated and never relabeled as 2026.",
            ),
            technical=t_om.uncertainty_note,
            confidence="Archived 2023 reference layer",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="Return to Whole Earth", action_type="show_on_globe", command=AIClientCommand(command="show_whole_earth"))],
            suggestions=["Take me to Point Nemo", "Show residential areas near Kakinada"],
        )

    if "point nemo" in low:
        t_pn = execute_named_tool("navigateToPointNemo", {})
        tools.append(t_pn)
        commands.append(AIClientCommand(command="toggle_point_nemo", params={"visible": True}))
        commands.append(AIClientCommand(command="fly_to_location", params={"name": "Point Nemo", "lat": -48.8767, "lon": -123.3933, "alt_m": 2_600_000}, label="Fly to Point Nemo"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                "Flying to **Point Nemo** (`-48.88°, -123.39°`), the oceanic pole of inaccessibility. Remember: Point Nemo is a geographic landmark **only** — never a guaranteed crash site or automatic safe landing target.",
            ),
            technical="Lukatelich 1992 reference pole coordinates; globe depth test active.",
            confidence="High (geographic coordinate reference)",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="Show Available Imagery", action_type="send_prompt", prompt="Show the available imagery of Point Nemo")],
            suggestions=["Show oil rigs in the Bay of Bengal", "Return to whole Earth view"],
        )

    if any(k in low for k in ("whole earth", "reset view", "reset earth", "zoom out")):
        commands.append(AIClientCommand(command="show_whole_earth", label="Show Whole Earth"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, "Returned the camera to the **whole-Earth view** and cleared temporary overlays."),
            technical="Executed resetEarthView() on single CesiumJS viewer.",
            confidence="High (direct UI command)",
            tools=[],
            blocks=[],
            commands=commands,
            actions=[],
            suggestions=["Explore a satellite", "Check collision risks"],
        )

    if "pause" in low:
        commands.append(AIClientCommand(command="pause_simulation", label="Pause Simulation"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, "Simulation playback paused cleanly."),
            technical="Dispatched pause_simulation command.",
            confidence="High",
            tools=[],
            blocks=[],
            commands=commands,
            actions=[],
            suggestions=["Return to whole Earth view"],
        )

    if any(k in low for k in ("trajectory", "next 30", "30-minute", "orbit path")):
        commands.append(AIClientCommand(command="set_trajectory_visible", params={"visible": True}, label="Show 30-Min Trajectory"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                f"Enabled the yellow **30-minute predicted trajectory**{f' for **{sel.object_name}**' if sel else ''}.",
            ),
            technical="Rendered SGP4 Earth-fixed predicted arc for the active selected satellite.",
            confidence="High (SGP4 propagated arc)",
            tools=[],
            blocks=[],
            commands=commands,
            actions=[],
            suggestions=["Are any objects approaching it?", "Is it experiencing any problems?"],
        )

    if any(k in low for k in ("uncertainty", "covariance", "cdm")):
        t_u = tool_get_uncertainty_6x6()
        tools.append(t_u)
        commands.append(AIClientCommand(command="show_uncertainty_ellipsoid", label="Render 3D 1σ/2σ/3σ Ellipsoid"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                f"{t_u.summary} **Public TLEs lack full 6×6 covariance**, so real uncertainty is shown as **`Uncertainty Unavailable`** unless a valid CCSDS CDM/OEM/OPM or simulated training covariance is supplied.",
            ),
            technical=f"CW 6x6 STM + continuous drag Q. MC 1σ containment: {t_u.payload.get('mc_validation', {}).get('along_track_1sigma_pct')}%.",
            confidence="Simulated training CDM covariance",
            tools=tools,
            blocks=blocks,
            commands=commands,
            actions=[AIActionCard(label="Render 3D Ellipsoid", action_type="show_on_globe", command=commands[0])],
            suggestions=["Check collision risks", "What happens if tracking accuracy decreases?"],
        )

    if "report" in low or "pdf" in low or "download" in low or "export" in low:
        commands.append(AIClientCommand(command="generate_report", params={"kind": "conversation_summary"}, label="Export PDF/CSV/JSON Report"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(
                req.language,
                "Ready to generate a downloadable **PDF 1.4, CSV, JSON, or GeoJSON** investigation report containing timestamps, sources, assumptions, and uncertainty limitations.",
            ),
            technical="Uses client-side DebrisWatch native report builder (`reports.ts`).",
            confidence="High",
            tools=[],
            blocks=[],
            commands=commands,
            actions=[AIActionCard(label="Generate Report (PDF)", action_type="generate_report")],
            suggestions=["Check collision risks", "Run a simulation"],
        )

    # Category filter commands ("show all agricultural satellites", "inactive satellites above India")
    # A question mentioning science or weather is not a request to change the globe.
    wants_filter = bool(re.search(r"\b(show|filter|display|highlight|list|enable|find)\b", low))
    for alias, (group_id, label) in _CATEGORY_ALIASES.items():
        category_only = low.startswith(alias) and (
            len(low.split()) == 1 or "satellite" in low or "missions" in low
        )
        if alias in low and (category_only or wants_filter):
            commands.append(AIClientCommand(command="filter_categories", params={"groups": [group_id]}, label=f"Filter: {label}"))
            loc = _extract_location(low)
            if loc:
                commands.append(AIClientCommand(command="fly_to_location", params={"name": loc[0], "lat": loc[1], "lon": loc[2], "alt_m": loc[3]}, label=f"Focus {loc[0]}"))
            return _finalize_response(
                req=req,
                reply=_localize_greeting(
                    req.language,
                    f"Filtered the 3D globe to **{label}**{f' and centered over **{loc[0]}**' if loc else ''}. Global collision screening remains independent of visual filters.",
                ),
                technical=f"Dispatched filter_categories(['{group_id}']).",
                confidence="High (active catalogue category filter)",
                tools=[],
                blocks=[],
                commands=commands,
                actions=[AIActionCard(label="Reset All Categories", action_type="show_on_globe", command=AIClientCommand(command="filter_categories", params={"groups": ["all"]}))],
                suggestions=["Return to whole Earth view", "Check collision risks"],
            )

    # Natural-language location navigation ("take me to India", "zoom into Kakinada")
    loc = _extract_location(low)
    if loc and any(k in low for k in ("take me", "zoom", "fly", "go to", "explore", "location", "near")):
        commands.append(AIClientCommand(command="fly_to_location", params={"name": loc[0], "lat": loc[1], "lon": loc[2], "alt_m": loc[3]}, label=f"Fly to {loc[0]}"))
        return _finalize_response(
            req=req,
            reply=_localize_greeting(req.language, f"Navigating smoothly to **{loc[0]}** (`{loc[1]:.2f}°, {loc[2]:.2f}°`). Your previous camera view is preserved."),
            technical=f"Cesium flyTo target ({loc[1]}, {loc[2]}, {loc[3]} m).",
            confidence="High",
            tools=[],
            blocks=[],
            commands=commands,
            actions=[AIActionCard(label="View Satellite Imagery", action_type="send_prompt", prompt=f"Show the latest available satellite image of {loc[0]}")],
            suggestions=[f"Show the latest available satellite image of {loc[0]}", "Return to whole Earth view"],
        )

    # Selected-satellite follow-ups ("show me this satellite's details", "what is its mission?")
    if sel and any(k in low for k in ("this satellite", "its mission", "details", "altitude", "orbit", "who operates", "what is it")):
        blocks.append(
            AIRichBlock(
                kind="satellite_card",
                title=f"{sel.object_name} (NORAD {sel.norad_id if sel.norad_id is not None else 'N/A'})",
                data=sel.model_dump(),
            )
        )
        reply = (
            f"**{sel.object_name}** (`NORAD {sel.norad_id}`, `{sel.object_id or 'ID unavailable'}`) — "
            f"Category: **{sel.category or 'Catalogue object'}**. "
            f"Mission: {sel.mission_objective or sel.mission_description or 'Mission purpose unavailable in the local catalogue.'} "
            f"Current predicted orbit: altitude **{f'{sel.altitude_km:.1f} km' if sel.altitude_km is not None else '—'}**, "
            f"speed **{f'{sel.velocity_km_s:.2f} km/s' if sel.velocity_km_s is not None else '—'}**, "
            f"inclination **{f'{sel.inclination_deg:.2f}°' if sel.inclination_deg is not None else '—'}**, "
            f"period **{f'{sel.period_min:.1f} min' if sel.period_min is not None else '—'}**."
        )
        return _finalize_response(
            req=req,
            reply=reply,
            technical=f"Source: {sel.data_source}. Epoch: {sel.epoch_utc or 'unknown'}. Health: {sel.health_status}. Uncertainty: {sel.position_uncertainty_label}.",
            confidence="Public GP predicted state (operator telemetry & 6x6 covariance unavailable)",
            tools=[],
            blocks=blocks,
            commands=[],
            actions=[
                AIActionCard(label="Show 30-Min Trajectory", action_type="show_on_globe", command=AIClientCommand(command="set_trajectory_visible", params={"visible": True})),
                AIActionCard(label="Check Approaching Objects", action_type="send_prompt", prompt="Are any objects approaching it?"),
                AIActionCard(label="Generate Report", action_type="generate_report"),
            ],
            suggestions=["Are any objects approaching it?", "Is it experiencing any problems?", "Show me the predicted trajectory."],
        )

    # Satellite search by NORAD ID or known keyword ("ISS", "Hubble", "Starlink", "Sentinel", "25544")
    norad_match = re.search(r"\b(\d{4,6})\b", msg)
    search_term = None
    if norad_match:
        search_term = norad_match.group(1)
    elif any(k in low for k in ("international space station", " iss", "iss ", "iss?", "iss.")) or low == "iss":
        search_term = "25544"
    elif "hubble" in low:
        search_term = "20580"
    elif "sentinel" in low:
        search_term = "SENTINEL-2"
    elif "search" in low or "find" in low or "show me " in low:
        cleaned = re.sub(r"\b(search|find|show me|locate|satellite|the|for|please|a)\b", "", low).strip(" ?!.")
        if len(cleaned) >= 2:
            search_term = cleaned

    if search_term:
        t_s = tool_search_satellite(search_term, limit=6)
        tools.append(t_s)
        matches = t_s.payload.get("matches") or []
        if matches:
            top = matches[0]
            blocks.append(AIRichBlock(kind="satellite_card", title=f"{top['name']} (NORAD {top['norad_id']})", data=top))
            commands.append(AIClientCommand(command="focus_satellite", params={"norad_id": top["norad_id"], "name": top["name"]}, label=f"Focus {top['name']}"))
            reply = (
                f"Found **{top['name']}** (`NORAD {top['norad_id']}`, `{top['object_id']}`) in the CelesTrak catalogue: "
                f"mean altitude **`{top['mean_altitude_km']} km`**, inclination **`{top['inclination_deg']}°`**, period **`{top['period_min']} min`**, "
                f"apogee/perigee **`{top['apogee_km']} / {top['perigee_km']} km`**. Flying the globe to it now."
            )
            return _finalize_response(
                req=req,
                reply=_localize_greeting(req.language, reply),
                technical=f"Epoch: {top['epoch_utc']}. Matched {len(matches)} out of {t_s.payload['catalog_count']:,} catalogue objects.",
                confidence="Public GP orbital prediction (no live operator telemetry)",
                tools=tools,
                blocks=blocks,
                commands=commands,
                actions=[
                    AIActionCard(label="Show on Globe", action_type="show_on_globe", command=commands[0]),
                    AIActionCard(label="Check Risks", action_type="send_prompt", prompt="Are any objects approaching it?"),
                ],
                suggestions=["What is its mission?", "Show me the predicted trajectory.", "Are any objects approaching it?"],
            )

    # Give concise, local explanations even if the model is not configured.
    topic = re.sub(r"[.?!]+$", "", msg.lower().strip())
    definitions = {
        "space debris": "Space debris is human-made material left in orbit after it stops serving a purpose. Examples include retired satellites, spent rocket stages and fragments.",
        "debriswatch": "DebrisWatch shows predicted satellite positions, reviews published close approaches and lets you explore fictional safety exercises.",
        "bruno": "I’m BRUNO, the DebrisWatch assistant. I can find satellites, explain their orbits and review available close-approach reports.",
        "tca": "TCA is the time of closest approach. It tells you when two objects are predicted to be nearest, without proving they will collide.",
        "a tle": "A two-line element set describes an orbit at a reference time. DebrisWatch uses it to predict positions. It contains no spacecraft health readings.",
        "a conjunction": "A conjunction is a predicted close approach between objects in orbit. A close approach alone cannot confirm a collision.",
    }
    term = re.sub(r"^(?:what is|explain|define|who is) ", "", topic)
    term = {"tle": "a tle", "conjunction": "a conjunction"}.get(term, term)
    if req.language == "en" and term in definitions:
        return _finalize_response(req, definitions[term], None, "Local definition", [], [], [], [], [])

    # Helpful contextual welcome / capability guide
    default_reply = (
        "Hello, I'm **DebrisWatch AI**. I operate on real DebrisWatch orbital tools — ask me to **locate a satellite** "
        "(e.g. `ISS` or `NORAD 25544`), **check collision risks**, **compare avoidance simulations**, "
        "**test degraded tracking**, **inspect satellite imagery** (e.g. `Kakinada`), **investigate an emergency**, "
        "**replay historical collisions**, or **generate a PDF/CSV/JSON report**."
    )
    if topic not in {"hi", "hello", "hey", "help", "what can you do", "hello bruno", "hi bruno"}:
        default_reply = _localized_core(
            req.language,
            "I don’t have a verified local answer for that. I can help with satellite searches, orbits and close approaches. Other questions may need a connected AI model.",
            "स्थानीय जानकारी में इस सवाल का उत्तर नहीं मिला। आप उपग्रह, कक्षा या निकट आने वाली वस्तुओं के बारे में पूछ सकते हैं।",
            "ఈ ప్రశ్నకు స్థానిక సమాచారం లేదు. ఉపగ్రహాల గురించి లేదా వాటి కక్ష్యల గురించి అడగండి.",
        )
    return _finalize_response(
        req=req,
        reply=_localize_greeting(req.language, default_reply),
        technical="Running deterministic intent-to-tool planner. Configure AI_PROVIDER & AI_API_KEY in .env to enable optional external LLM synthesis.",
        confidence="Local Assistant Mode",
        tools=[],
        blocks=[],
        commands=[],
        actions=[
            AIActionCard(label="Highest Collision Risk", action_type="send_prompt", prompt="Which satellite is currently at the highest predicted collision risk?"),
            AIActionCard(label="Locate ISS (25544)", action_type="send_prompt", prompt="Show me the International Space Station"),
            AIActionCard(label="Imagery · Kakinada", action_type="send_prompt", prompt="Show the latest available satellite image of Kakinada"),
        ],
        suggestions=[
            "Which satellite is currently at the highest predicted collision risk?",
            "Show me the International Space Station",
            "Run a simulated battery thermal emergency",
            "Show the latest available satellite image of Kakinada",
        ],
    )
