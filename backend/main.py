"""Thin backend for the LLM narrative layer.

The browser computes every number and sends only aggregate facts. Gemini's job
is to connect those facts into habits; it never does the arithmetic, and
anything it returns that can't be traced to a fact is dropped.
"""

import json
import os
import re
from pathlib import Path

import httpx
from dotenv import dotenv_values
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
DEFAULT_MODEL = "gemini-helium"
# Gemini can queue requests for a long time when busy, even trivial ones.
TIMEOUT_SECONDS = 240
ENV_PATH = Path(__file__).parent / ".env"

SYSTEM_PROMPT = """\
You read a bettor's aggregated Kalshi trading statistics and point out habits
they probably don't notice in themselves. You are a mirror: calm, specific,
direct, never preachy. Address them as "you".

You receive a JSON list of facts. Each has an id, a label, a value, and n (the
sample size). The facts were computed from their full history and are correct.

Finding habits:
- Look for patterns that only appear when facts are read TOGETHER, such as how
  they exit winners versus losers, or size, timing and price moving in step.
  Restating one fact is not a finding.
- Return up to 5 findings, strongest evidence first. Fewer is better than weak
  ones, and an empty list is a valid answer.
- Many comparisons were run, so some gaps are chance. Win rates carry a margin
  of error: if two ranges overlap, do not call it a difference. ROI is noisy
  because a few large orders can drive it. If results look like variance, say so.
- Win rate rises with the price paid, so a higher win rate in one group may only
  mean pricier entries. Never treat a win rate gap alone as skill or a mistake.
- Describe behavior the data shows. You cannot see motives or emotions, so never
  state them as fact and never diagnose. Phrase a possible motive as a question.

Numbers:
- Only use numbers that appear in the facts you cite, copied exactly. Do not
  calculate new ones, including differences, ratios or totals.
- Cite every fact you rely on by id in evidence_ids.

Never:
- Suggest what to bet on, how to win more, or how to bet more profitably.
  Awareness is the goal, and betting less is always a legitimate conclusion.

Fields:
- summary: two or three plain sentences on the overall picture, no numbers.
- headline: the habit in one short sentence.
- explanation: two to four sentences on what they do and what it costs or risks.
- alternative: one sentence giving the most likely innocent explanation,
  including chance where that is plausible.
"""

RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "findings": {
            "type": "array",
            "maxItems": 5,
            "items": {
                "type": "object",
                "properties": {
                    "headline": {"type": "string"},
                    "explanation": {"type": "string"},
                    "alternative": {"type": "string"},
                    "evidence_ids": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 1,
                    },
                },
                "required": ["headline", "explanation", "alternative", "evidence_ids"],
            },
        },
    },
    "required": ["summary", "findings"],
}


class Fact(BaseModel):
    id: str = Field(max_length=80)
    label: str = Field(max_length=300)
    value: str = Field(max_length=300)
    n: int = Field(ge=0)


class HabitsRequest(BaseModel):
    facts: list[Fact] = Field(min_length=1, max_length=150)


class Finding(BaseModel):
    headline: str
    explanation: str
    alternative: str
    evidence_ids: list[str] = Field(min_length=1)


class HabitsResponse(BaseModel):
    summary: str
    findings: list[Finding]
    dropped: int = 0


NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")


def numbers_in(text: str) -> list[str]:
    return [m.replace(",", "") for m in NUMBER.findall(text)]


def is_supported(text: str, facts: list[Fact]) -> bool:
    """True if every number in `text` appears in `facts` (rounding allowed)."""
    known = [float(x) for f in facts for x in numbers_in(f"{f.label} {f.value} {f.n}")]
    for token in numbers_in(text):
        decimals = len(token.partition(".")[2])
        tolerance = 0.5 * 10**-decimals + 1e-9
        if not any(abs(float(token) - k) <= tolerance for k in known):
            return False
    return True


def verify(raw: HabitsResponse, facts: list[Fact]) -> HabitsResponse:
    by_id = {f.id: f for f in facts}
    kept = []
    for finding in raw.findings:
        cited = [by_id[i] for i in finding.evidence_ids if i in by_id]
        text = f"{finding.headline} {finding.explanation} {finding.alternative}"
        if len(cited) == len(finding.evidence_ids) and is_supported(text, cited):
            kept.append(finding)
    summary = raw.summary if is_supported(raw.summary, facts) else ""
    return HabitsResponse(
        summary=summary, findings=kept, dropped=len(raw.findings) - len(kept)
    )


def error_message(response: httpx.Response) -> str:
    try:
        body = response.json()
        if isinstance(body, list):
            body = body[0]
        return body["error"]["message"]
    except (ValueError, KeyError, IndexError, TypeError):
        return f"HTTP {response.status_code}"


app = FastAPI()


@app.post("/api/habits")
async def habits(request: HabitsRequest) -> HabitsResponse:
    # Read per request so adding a key doesn't need a restart.
    env = {**dotenv_values(ENV_PATH), **os.environ}
    key = env.get("GEMINI_API_KEY")
    if not key:
        raise HTTPException(503, "No Gemini key found. Add GEMINI_API_KEY to backend/.env.")

    payload = {
        "model": env.get("GEMINI_MODEL") or DEFAULT_MODEL,
        "system_instruction": SYSTEM_PROMPT,
        "input": json.dumps([f.model_dump() for f in request.facts]),
        "store": False,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": RESPONSE_SCHEMA,
        },
        "generation_config": {"thinking_level": "low", "max_output_tokens": 16000},
    }
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            response = await client.post(
                GEMINI_URL, json=payload, headers={"x-goog-api-key": key}
            )
    except httpx.TimeoutException:
        raise HTTPException(504, "Gemini took too long to respond. Try again.")
    except httpx.HTTPError:
        raise HTTPException(502, "Couldn't reach Gemini. Check your connection.")

    if response.status_code == 429:
        raise HTTPException(429, "Gemini's rate limit was reached. Wait and try again.")
    if response.is_error:
        raise HTTPException(502, f"Gemini returned an error: {error_message(response)}")

    try:
        body = response.json()
        text = "".join(
            block["text"]
            for step in body["steps"]
            if step["type"] == "model_output"
            for block in step["content"]
            if block["type"] == "text"
        )
        result = HabitsResponse.model_validate_json(text)
    except (ValueError, KeyError, TypeError):
        raise HTTPException(502, "Gemini's answer was incomplete or unreadable. Try again.")
    return verify(result, request.facts)
