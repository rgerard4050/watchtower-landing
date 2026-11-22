from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import Request, urlopen

from .models import AuditEntry, Event, VerifiedAssetContext


class CanonicalRepositoryError(RuntimeError):
    pass


class AuthorizationError(CanonicalRepositoryError):
    pass


class AuthenticationError(AuthorizationError):
    pass


class ReadOnlyViolation(CanonicalRepositoryError):
    pass


class SupabaseTransport:
    def __init__(self, url: str, public_key: str, service_key: str | None = None):
        self.url = url.rstrip("/")
        self.public_key = public_key
        self.service_key = service_key

    def request(
        self,
        method: str,
        path: str,
        *,
        bearer_token: str | None = None,
        body: dict[str, Any] | None = None,
        service: bool = False,
    ) -> Any:
        key = self.service_key if service else self.public_key
        if not key:
            raise CanonicalRepositoryError("Required server-side Supabase key is not configured.")
        token = key if service else bearer_token
        headers = {
            "apikey": key,
            "accept": "application/json",
        }
        if token:
            headers["authorization"] = f"Bearer {token}"
        data = None
        if body is not None:
            headers["content-type"] = "application/json"
            data = json.dumps(body, separators=(",", ":")).encode("utf-8")
        request = Request(f"{self.url}{path}", data=data, headers=headers, method=method)
        try:
            with urlopen(request, timeout=30) as response:
                raw = response.read().decode("utf-8")
                return json.loads(raw) if raw else None
        except HTTPError as error:
            raw = error.read().decode("utf-8", errors="replace")
            try:
                detail = json.loads(raw)
                message = detail.get("message") or detail.get("msg") or detail.get("error_description") or raw
            except json.JSONDecodeError:
                message = raw or str(error)
            if error.code == 401:
                raise AuthenticationError(str(message)) from error
            if error.code == 403:
                raise AuthorizationError(str(message)) from error
            raise CanonicalRepositoryError(f"Supabase request failed ({error.code}): {message}") from error
        except URLError as error:
            raise CanonicalRepositoryError(f"Supabase is unavailable: {error.reason}") from error


class CanonicalSupabaseRepository:
    """Read-only operational adapter plus an isolated Discovery Loop write hook."""

    def __init__(self, access_token: str, transport: SupabaseTransport):
        self.access_token = access_token
        self.transport = transport
        self.audit_entries: list[AuditEntry] = []
        self.learning_signals: list[dict[str, Any]] = []

    @classmethod
    def from_environment(cls, access_token: str):
        url = os.environ.get("SUPABASE_URL", "").strip()
        public_key = (
            os.environ.get("SUPABASE_ANON_KEY", "").strip()
            or os.environ.get("SUPABASE_PUBLISHABLE_KEY", "").strip()
        )
        service_key = (
            os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.environ.get("SUPABASE_SECRET_KEY", "").strip()
            or None
        )
        if not url or not public_key:
            raise CanonicalRepositoryError("SUPABASE_URL and a server-side Supabase public key are required.")
        if os.environ.get("VERCEL_ENV", "").strip() == "preview":
            expected_ref = os.environ.get("SUPABASE_EXPECTED_PROJECT_REF", "").strip().lower()
            hostname = (urlparse(url).hostname or "").lower()
            suffix = ".supabase.co"
            actual_ref = hostname[: -len(suffix)] if hostname.endswith(suffix) else ""
            if not expected_ref:
                raise CanonicalRepositoryError(
                    "SUPABASE_EXPECTED_PROJECT_REF is required for Vercel Preview."
                )
            if not actual_ref or actual_ref != expected_ref:
                raise CanonicalRepositoryError(
                    "Vercel Preview Supabase project selection does not match "
                    "SUPABASE_EXPECTED_PROJECT_REF."
                )
        return cls(access_token, SupabaseTransport(url, public_key, service_key))

    def authenticate_operator(self) -> dict[str, Any]:
        user = self.transport.request(
            "GET",
            "/auth/v1/user",
            bearer_token=self.access_token,
        )
        user_id = str((user or {}).get("id") or "")
        if not user_id:
            raise AuthorizationError("A valid Supabase user session is required.")
        rows = self._select("operators", {"select": "id,name", "id": f"eq.{user_id}", "limit": "1"})
        if not rows:
            raise AuthorizationError("This authenticated account is not an authorized Watchtower operator.")
        return user

    def load_verified_asset_context(self, job_id: int) -> VerifiedAssetContext:
        assets = self._select(
            "vw_verified_assets",
            {"select": "*", "job_id": f"eq.{job_id}", "limit": "1"},
        )
        if not assets:
            raise CanonicalRepositoryError("Verified asset not found or not visible to this operator.")
        asset = assets[0]
        job = self._one("jobs", "id", asset["job_id"])
        scan = self._one("scans", "id", asset.get("scan_id"))
        intake = self._one("intakes", "id", asset.get("intake_id"))
        passport = self._one("passports", "id", asset.get("passport_id"))
        manifest = self._one("manifests", "id", asset.get("manifest_id"))
        events = self._select(
            "job_events",
            {
                "select": "id,event_type,actor,notes,created_at",
                "job_id": f"eq.{job_id}",
                "order": "created_at.asc",
            },
        )
        listings = self._select(
            "material_listings",
            {
                "select": "id,manifest_id,passport_id,material_type,grade,available_weight,asking_price,status,created_at,updated_at",
                "passport_id": f"eq.{asset.get('passport_id')}",
                "order": "created_at.desc",
            },
        ) if asset.get("passport_id") is not None else []
        transactions = self._transactions(listings, asset.get("manifest_id"))
        completed = next((row for row in transactions if row.get("status") == "COMPLETED"), None)
        listing = listings[0] if listings else None
        marketplace_state = (
            "COMPLETED"
            if completed
            else str((listing or {}).get("status") or "UNLISTED")
        )
        verified_at = asset.get("verified_asset_at")

        return VerifiedAssetContext(
            asset_id=str(asset.get("passport_number") or asset.get("passport_id") or asset["job_id"]),
            passport_id=asset.get("passport_id"),
            passport_number=asset.get("passport_number"),
            job_id=int(asset["job_id"]),
            scan_id=str(asset["scan_id"]) if asset.get("scan_id") else None,
            intake_id=str(asset["intake_id"]) if asset.get("intake_id") else None,
            intake_number=(intake or {}).get("intake_number"),
            manifest_id=asset.get("manifest_id"),
            manifest_number=asset.get("manifest_number") or (manifest or {}).get("manifest_id"),
            material=asset.get("material"),
            grade=asset.get("grade"),
            weight_lb=_number(asset.get("weight_lb")),
            realized_value=_number(asset.get("realized_value")),
            original_estimated_value=_number(asset.get("original_estimated_value")),
            variance_value=_number(asset.get("variance_value")),
            variance_pct=_number(asset.get("variance_pct")),
            custody_status=asset.get("custody_status"),
            asset_status=asset.get("asset_status"),
            job_status=asset.get("job_status"),
            verified_asset_at=verified_at,
            acquired_at=asset.get("acquired_at"),
            inventory_age_days=_age_days(verified_at),
            resident_id=str(asset["resident_id"]) if asset.get("resident_id") else None,
            source_type=(job or {}).get("source_type"),
            evidence_available=bool(asset.get("photo_path")),
            evidence_path=asset.get("photo_path"),
            provenance_summary=_provenance_summary(events, asset.get("custody_status")),
            provenance_events=events,
            current_marketplace_state=marketplace_state,
            existing_listing_state=listing,
            completed_transaction=completed,
        )

    def mutate(self, collection, entity_id, value):
        raise ReadOnlyViolation("Compass recommendation runtime cannot mutate operational state.")

    def get(self, collection, entity_id):
        return None

    def append(self, collection, value):
        if collection != "learning_signals":
            raise ReadOnlyViolation("Compass repository permits only ephemeral learning signals.")
        self.learning_signals.append(value)

    def audit(self, entry: AuditEntry):
        self.audit_entries.append(entry)

    def record_hypothesis(self, event: Event) -> dict[str, Any] | None:
        if not self.transport.service_key:
            return None
        payload = event.payload
        recommendation = payload.get("recommendation") or {}
        context = payload.get("context") or {}
        return self.transport.request(
            "POST",
            "/rest/v1/rpc/discovery_record_hypothesis",
            service=True,
            body={
                "p_agent_name": "Compass",
                "p_agent_version": "bridge-v1",
                "p_model_provider": payload.get("model_provider") or "Anthropic",
                "p_model_name": payload.get("model_name"),
                "p_objective": "Recommend the next safe action for a verified asset.",
                "p_entity_type": "verified_asset",
                "p_entity_id": event.entity_id,
                "p_hypothesis_type": "asset_disposition",
                "p_claim": recommendation,
                "p_confidence": recommendation.get("confidence"),
                "p_expected_value_usd": recommendation.get("estimated_upside"),
                "p_expected_outcome": {
                    "recommended_action": recommendation.get("recommended_action"),
                    "proposed_tool": recommendation.get("proposed_tool"),
                },
                "p_context": context,
            },
        )

    def _one(self, table: str, column: str, value: Any) -> dict[str, Any] | None:
        if value is None:
            return None
        rows = self._select(table, {"select": "*", column: f"eq.{value}", "limit": "1"})
        return rows[0] if rows else None

    def _select(self, table: str, parameters: dict[str, str]) -> list[dict[str, Any]]:
        query = urlencode(parameters, quote_via=quote, safe="(),.*")
        result = self.transport.request(
            "GET",
            f"/rest/v1/{table}?{query}",
            bearer_token=self.access_token,
        )
        return list(result or [])

    def _transactions(self, listings: list[dict[str, Any]], manifest_id: Any) -> list[dict[str, Any]]:
        columns = "id,listing_id,offer_id,buyer_id,seller_id,manifest_id,final_price,final_weight,status,created_at,updated_at"
        found: dict[Any, dict[str, Any]] = {}
        listing_ids = [str(item["id"]) for item in listings if item.get("id") is not None]
        if listing_ids:
            rows = self._select(
                "marketplace_transactions",
                {"select": columns, "listing_id": f"in.({','.join(listing_ids)})", "order": "created_at.desc"},
            )
            found.update({row.get("id"): row for row in rows})
        if manifest_id is not None:
            rows = self._select(
                "marketplace_transactions",
                {"select": columns, "manifest_id": f"eq.{manifest_id}", "order": "created_at.desc"},
            )
            found.update({row.get("id"): row for row in rows})
        return sorted(found.values(), key=lambda row: str(row.get("created_at") or ""), reverse=True)


def _number(value: Any) -> float | None:
    if value is None or value == "":
        return None
    return float(value)


def _age_days(value: str | None) -> int | None:
    if not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return max(0, (datetime.now(timezone.utc) - parsed.astimezone(timezone.utc)).days)


def _provenance_summary(events: list[dict[str, Any]], custody: str | None) -> str:
    event_types = [str(row.get("event_type")) for row in events if row.get("event_type")]
    if not event_types:
        return f"No canonical job events are visible; current custody is {custody or 'not recorded'}."
    return f"{len(event_types)} canonical job events; latest is {event_types[-1]}; current custody is {custody or 'not recorded'}."
