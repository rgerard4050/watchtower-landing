from __future__ import annotations

from typing import Any

from .models import AgentResult, CompassRecommendation, Event, VerifiedAssetContext


def _missing_information(context: VerifiedAssetContext) -> list[str]:
    fields = (
        ("material", context.material),
        ("grade", context.grade),
        ("verified weight", context.weight_lb),
        ("realized material value", context.realized_value),
        ("verified custody", context.custody_status),
        ("pickup evidence", context.evidence_available),
    )
    return [label for label, value in fields if value is None or value is False or value == ""]


def build_observations(context: VerifiedAssetContext) -> dict[str, Any]:
    missing = _missing_information(context)
    verified = context.asset_status == "VERIFIED"
    yard_custody = context.custody_status == "YARD"
    has_listing = context.existing_listing_state is not None
    marketplace_ready = verified and yard_custody and not any(
        item in missing for item in ("material", "verified weight", "realized material value")
    )

    economics: list[str] = []
    if context.realized_value is not None:
        economics.append(f"Recorded realized material value is ${context.realized_value:.2f}.")
    if context.original_estimated_value is not None:
        economics.append(f"Original recorded estimate is ${context.original_estimated_value:.2f}.")
    if context.variance_value is not None:
        economics.append(f"Recorded value variance is ${context.variance_value:.2f}.")

    return {
        "asset_readiness": "VERIFIED" if verified else "NEEDS_REVIEW",
        "missing_information": missing,
        "value_characteristics": economics,
        "provenance_quality": {
            "custody": context.custody_status,
            "event_count": len(context.provenance_events),
            "evidence_available": context.evidence_available,
            "summary": context.provenance_summary,
        },
        "marketplace_readiness": {
            "ready": marketplace_ready,
            "current_state": context.current_marketplace_state,
            "existing_listing": has_listing,
        },
        "possible_disposition_paths": ["HOLD", "PREPARE_FOR_MARKET", "FIND_BUYER", "NEEDS_REVIEW"],
        "operational_blockers": missing,
        "economic_considerations": economics or ["No canonical value comparison is available."],
        "buyer_demand_known": False,
    }


class VerifiedAssetReasoning:
    provider = "Watchtower"
    model = "verified-asset-rules-v1"

    def synthesize(self, *, context, observations, question):
        market = observations["marketplace_readiness"]
        missing = observations["missing_information"]
        if market["existing_listing"]:
            action = "HOLD"
            summary = "This asset already has a marketplace record."
            reason = "Review the existing listing or transaction before preparing a new listing."
            steps = ["Review the existing marketplace record."]
        elif market["ready"] and not missing:
            action = "PREPARE_FOR_MARKET"
            summary = "The verified asset is ready for marketplace review."
            reason = "The record includes verified yard custody, material, grade, weight, value, and evidence."
            steps = ["Review the verified asset record and buyer requirements before listing."]
        else:
            action = "NEEDS_REVIEW"
            summary = "This asset needs more verification before marketplace review."
            reason = "Marketplace review requires a verified asset in yard custody with complete evidence."
            steps = [f"Verify {field}." for field in missing] or ["Review verification status and yard custody."]

        return CompassRecommendation(
            asset_id=context.asset_id, summary=summary, recommended_action=action,
            reason=reason, confidence=1.0, missing_information=missing, next_steps=steps,
        )


class MarketplaceRecommendationAgent:
    """Read-only adaptation of the marketplace specialist boundary."""

    name = "marketplace_recommendation"

    def __init__(self, repository, reasoning_model):
        self.r = repository
        self.reasoning_model = reasoning_model

    def handle(self, event):
        context = VerifiedAssetContext.model_validate(event.payload.get("context"))
        observations = build_observations(context)
        recommendation = self.reasoning_model.synthesize(
            context=context,
            observations=observations,
            question=str(event.payload.get("question") or "What should we do with this verified asset?"),
        )

        generated = Event(
            type="asset.recommendation.generated",
            actor_id=event.actor_id,
            entity_id=context.asset_id,
            payload={
                "recommendation": recommendation.model_dump(mode="json"),
                "context": context.model_dump(mode="json"),
                "observations": observations,
                "model_provider": getattr(self.reasoning_model, "provider", "Unspecified"),
                "model_name": self.reasoning_model.model,
            },
            causation_id=event.id,
            correlation_id=event.correlation_id,
        )
        return AgentResult(
            agent=self.name,
            emitted_events=[generated],
            output={"observations": observations},
        )


class RecommendationLearningAgent:
    """Persists a discovery hypothesis without changing operational asset state."""

    name = "recommendation_learning"

    def __init__(self, repository):
        self.r = repository

    def handle(self, event):
        if event.type != "asset.recommendation.generated":
            return AgentResult(agent=self.name, status="ignored")
        try:
            result = self.r.record_hypothesis(event)
            return AgentResult(
                agent=self.name,
                status="recorded" if result else "not_configured",
                output={"discovery": result or {}},
            )
        except Exception as error:
            return AgentResult(
                agent=self.name,
                status="record_failed",
                notes=[str(error)],
            )
