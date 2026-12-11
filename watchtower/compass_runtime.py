from __future__ import annotations

import os

from .anthropic_reasoning import AnthropicReasoningAdapter
from .compass_agents import VerifiedAssetReasoning
from .models import CompassRecommendation, Event, VerifiedAssetContext
from .orchestrator import Orchestrator


class CompassRuntimeError(RuntimeError):
    pass


class CompassRuntime:
    """Thin bridge into the canonical event-driven Orchestrator."""

    def __init__(self, repository, reasoning_model=None):
        self.repository = repository
        if reasoning_model is None:
            provider = os.environ.get("COMPASS_REASONING_PROVIDER", "").strip().lower() or "rules"
            if provider == "rules":
                reasoning_model = VerifiedAssetReasoning()
            elif provider == "anthropic":
                reasoning_model = AnthropicReasoningAdapter()
            else:
                raise CompassRuntimeError("Compass reasoning provider is not configured.")
        self.reasoning_model = reasoning_model
        self.orchestrator = Orchestrator(
            repository,
            recommendation_model=self.reasoning_model,
        )

    def recommend(
        self,
        *,
        context: VerifiedAssetContext,
        actor_id: str,
        question: str,
    ) -> CompassRecommendation:
        events = self.orchestrator.process(
            Event(
                type="asset.recommendation.requested",
                actor_id=actor_id,
                entity_id=context.asset_id,
                payload={
                    "question": question,
                    "context": context.model_dump(mode="json"),
                },
            )
        )
        generated = next(
            (event for event in events if event.type == "asset.recommendation.generated"),
            None,
        )
        if generated is None:
            raise CompassRuntimeError("Compass did not emit a recommendation event.")
        return CompassRecommendation.model_validate(generated.payload.get("recommendation"))
