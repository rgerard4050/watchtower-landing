from __future__ import annotations

import json
import os
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from pydantic import ValidationError

from .models import CompassRecommendation, VerifiedAssetContext


DEFAULT_MODEL = "claude-haiku-4-5-20251001"
ALLOWED_TOOL = "create_listing_from_job"


class AnthropicReasoningError(RuntimeError):
    pass


class AnthropicReasoningAdapter:
    provider = "Anthropic"

    def __init__(self, api_key: str | None = None, model: str | None = None):
        self.api_key = (api_key or os.environ.get("ANTHROPIC_API_KEY") or "").strip()
        self.model = (model or os.environ.get("COMPASS_MODEL") or DEFAULT_MODEL).strip()
        if not self.api_key:
            raise AnthropicReasoningError("ANTHROPIC_API_KEY is not configured on the server.")

    def synthesize(
        self,
        *,
        context: VerifiedAssetContext,
        observations: dict[str, Any],
        question: str,
    ) -> CompassRecommendation:
        prompt = {
            "question": question,
            "canonical_context": context.model_dump(mode="json"),
            "specialist_observations": observations,
        }
        raw = self._call(prompt)
        recommendation = self._validate(raw)

        recommendation.asset_id = context.asset_id
        if not observations["marketplace_readiness"]["ready"]:
            recommendation.proposed_tool = None
        if observations["marketplace_readiness"]["existing_listing"]:
            recommendation.proposed_tool = None
        if recommendation.proposed_tool and recommendation.recommended_action != "PREPARE_FOR_MARKET":
            recommendation.proposed_tool = None

        # V1 has no canonical buyer-demand or price-support input for future upside.
        recommendation.estimated_upside = None
        return CompassRecommendation.model_validate(recommendation.model_dump())

    def _call(self, prompt: dict[str, Any]) -> dict[str, Any]:
        system = """You are Compass, Watchtower's head operational AI. Give one conservative recommendation for a verified recycling asset.

Use only the canonical context and specialist observations supplied. Never fabricate buyer demand, pricing, grade, weight, provenance, or future value. Never write SQL and never claim an action was executed. ASK COMPASS is read-only.

recommended_action must be one of HOLD, PREPARE_FOR_MARKET, FIND_BUYER, NEEDS_REVIEW.
proposed_tool must be null or create_listing_from_job. Propose that tool only when the asset is marketplace-ready and has no existing listing. estimated_upside must be null because V1 has no supported buyer-demand pricing input.

Return ONLY one JSON object with exactly these keys:
asset_id, summary, recommended_action, reason, estimated_upside, confidence, missing_information, next_steps, proposed_tool."""
        body = {
            "model": self.model,
            "max_tokens": 1200,
            "temperature": 0,
            "system": system,
            "messages": [
                {
                    "role": "user",
                    "content": json.dumps(prompt, separators=(",", ":"), ensure_ascii=False),
                }
            ],
        }
        request = Request(
            "https://api.anthropic.com/v1/messages",
            data=json.dumps(body).encode("utf-8"),
            headers={
                "content-type": "application/json",
                "x-api-key": self.api_key,
                "anthropic-version": "2023-06-01",
            },
            method="POST",
        )
        try:
            with urlopen(request, timeout=60) as response:
                result = json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            raise AnthropicReasoningError(f"Anthropic request failed ({error.code}): {detail}") from error
        except URLError as error:
            raise AnthropicReasoningError(f"Anthropic is unavailable: {error.reason}") from error

        text = next((item.get("text", "") for item in result.get("content", []) if item.get("type") == "text"), "")
        clean = text.replace("```json", "").replace("```", "").strip()
        try:
            value = json.loads(clean)
        except json.JSONDecodeError as error:
            raise AnthropicReasoningError("Anthropic did not return valid recommendation JSON.") from error
        if not isinstance(value, dict):
            raise AnthropicReasoningError("Anthropic recommendation must be a JSON object.")
        return value

    @staticmethod
    def _validate(value: dict[str, Any]) -> CompassRecommendation:
        try:
            return CompassRecommendation.model_validate(value)
        except ValidationError as error:
            raise AnthropicReasoningError(f"Recommendation failed schema validation: {error}") from error
