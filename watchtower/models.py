from __future__ import annotations
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4
from pydantic import BaseModel, ConfigDict, Field

def utc_now(): return datetime.now(timezone.utc).isoformat()
class Event(BaseModel):
    id: str = Field(default_factory=lambda: f"evt_{uuid4().hex[:12]}")
    type: str
    actor_id: str | None = None
    entity_id: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)
    causation_id: str | None = None
    correlation_id: str = Field(default_factory=lambda: f"corr_{uuid4().hex[:12]}")
    created_at: str = Field(default_factory=utc_now)
class AgentResult(BaseModel):
    agent: str
    status: str = "completed"
    emitted_events: list[Event] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    output: dict[str, Any] = Field(default_factory=dict)
class AuditEntry(BaseModel):
    event: Event
    route: list[str]
    results: list[AgentResult]
    created_at: str = Field(default_factory=utc_now)


class VerifiedAssetContext(BaseModel):
    """Normalized, read-only context sourced from canonical Watchtower tables."""

    asset_id: str
    passport_id: int | None = None
    passport_number: str | None = None
    job_id: int
    scan_id: str | None = None
    intake_id: str | None = None
    intake_number: str | None = None
    manifest_id: int | None = None
    manifest_number: str | None = None
    material: str | None = None
    grade: str | None = None
    weight_lb: float | None = None
    realized_value: float | None = None
    original_estimated_value: float | None = None
    variance_value: float | None = None
    variance_pct: float | None = None
    custody_status: str | None = None
    asset_status: str | None = None
    job_status: str | None = None
    verified_asset_at: str | None = None
    acquired_at: str | None = None
    inventory_age_days: int | None = None
    resident_id: str | None = None
    source_type: str | None = None
    evidence_available: bool = False
    evidence_path: str | None = None
    provenance_summary: str
    provenance_events: list[dict[str, Any]] = Field(default_factory=list)
    current_marketplace_state: str
    existing_listing_state: dict[str, Any] | None = None
    completed_transaction: dict[str, Any] | None = None


class CompassRecommendation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: str
    summary: str = Field(min_length=1, max_length=600)
    recommended_action: Literal[
        "HOLD",
        "PREPARE_FOR_MARKET",
        "FIND_BUYER",
        "NEEDS_REVIEW",
    ]
    reason: str = Field(min_length=1, max_length=1600)
    estimated_upside: float | None = None
    confidence: float = Field(ge=0, le=1)
    missing_information: list[str] = Field(default_factory=list, max_length=12)
    next_steps: list[str] = Field(default_factory=list, max_length=8)
    proposed_tool: Literal["create_listing_from_job"] | None = None
