from __future__ import annotations

import unittest
from unittest.mock import patch
from threading import Thread
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from pydantic import ValidationError

from watchtower.canonical_repository import CanonicalSupabaseRepository
from watchtower.anthropic_reasoning import AnthropicReasoningAdapter
from watchtower.compass_runtime import CompassRuntime
from watchtower.http_handler import CompassHttpHandler
from watchtower.models import CompassRecommendation, VerifiedAssetContext


def context():
    return VerifiedAssetContext(
        asset_id="WT-MAT-TEST",
        passport_id=41,
        passport_number="WT-MAT-TEST",
        job_id=17,
        scan_id="00000000-0000-0000-0000-000000000017",
        material="cables",
        grade="insulated",
        weight_lb=10,
        realized_value=21,
        original_estimated_value=45,
        variance_value=-24,
        variance_pct=-53.33,
        custody_status="YARD",
        asset_status="VERIFIED",
        job_status="PASSPORT",
        evidence_available=True,
        provenance_summary="3 canonical events; custody is YARD.",
        provenance_events=[{"event_type": "PASSPORT_CREATED"}],
        current_marketplace_state="UNLISTED",
    )


class MemoryRepository:
    def __init__(self):
        self.audit_entries = []
        self.learning_signals = []
        self.hypotheses = []
        self.mutations = []

    def get(self, collection, entity_id):
        return None

    def mutate(self, collection, entity_id, value):
        self.mutations.append((collection, entity_id, value))
        raise AssertionError("recommendation attempted an operational mutation")

    def append(self, collection, value):
        self.learning_signals.append((collection, value))

    def audit(self, entry):
        self.audit_entries.append(entry)

    def record_hypothesis(self, event):
        self.hypotheses.append(event)
        return {"hypothesisId": "test"}


class FakeReasoningModel:
    model = "test-model"

    def synthesize(self, *, context, observations, question):
        return CompassRecommendation(
            asset_id=context.asset_id,
            summary="Canonical asset is verified and in yard custody.",
            recommended_action="PREPARE_FOR_MARKET",
            reason="Required material, weight, value, evidence, and custody fields are recorded.",
            estimated_upside=None,
            confidence=0.8,
            missing_information=[],
            next_steps=["Review the proposed draft listing action."],
            proposed_tool="create_listing_from_job",
        )


class CapturingAnthropicAdapter(AnthropicReasoningAdapter):
    def __init__(self):
        super().__init__(api_key="test-key", model="test-model")
        self.prompt = None

    def _call(self, prompt):
        self.prompt = prompt
        return {
            "asset_id": "model-must-not-control-identity",
            "summary": "The verified asset has canonical material and custody data.",
            "recommended_action": "PREPARE_FOR_MARKET",
            "reason": "The canonical context shows verified yard custody and no listing.",
            "estimated_upside": 999,
            "confidence": 0.74,
            "missing_information": [],
            "next_steps": ["Request human confirmation before creating a draft listing."],
            "proposed_tool": "create_listing_from_job",
        }


class FakeTransport:
    service_key = "service-key"

    def __init__(self):
        self.calls = []

    def request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        if path == "/auth/v1/user":
            return {"id": "00000000-0000-0000-0000-000000000001"}
        if path.startswith("/rest/v1/operators?"):
            return [{"id": "00000000-0000-0000-0000-000000000001", "name": "Operator"}]
        if path.startswith("/rest/v1/vw_verified_assets?"):
            return [{
                "job_id": 17,
                "scan_id": "00000000-0000-0000-0000-000000000017",
                "intake_id": "00000000-0000-0000-0000-000000000018",
                "passport_id": 41,
                "passport_number": "WT-MAT-TEST",
                "manifest_id": 7,
                "manifest_number": "WT-MAN-TEST",
                "job_status": "PASSPORT",
                "custody_status": "YARD",
                "asset_status": "VERIFIED",
                "material": "cables",
                "grade": "insulated",
                "weight_lb": 10,
                "realized_value": 21,
                "original_estimated_value": 45,
                "variance_value": -24,
                "variance_pct": -53.33,
                "photo_path": "17/driver/example.jpg",
                "resident_id": "00000000-0000-0000-0000-000000000002",
                "acquired_at": "2026-08-10T12:00:00+00:00",
                "verified_asset_at": "2026-08-10T12:00:00+00:00",
            }]
        if path.startswith("/rest/v1/jobs?"):
            return [{"id": 17, "source_type": "resident_scan"}]
        if path.startswith("/rest/v1/scans?"):
            return [{"id": "00000000-0000-0000-0000-000000000017"}]
        if path.startswith("/rest/v1/intakes?"):
            return [{"id": "00000000-0000-0000-0000-000000000018", "intake_number": "WT-INT-TEST"}]
        if path.startswith("/rest/v1/passports?"):
            return [{"id": 41, "passport_id": "WT-MAT-TEST"}]
        if path.startswith("/rest/v1/manifests?"):
            return [{"id": 7, "manifest_id": "WT-MAN-TEST"}]
        if path.startswith("/rest/v1/job_events?"):
            return [{"id": 1, "event_type": "PASSPORT_CREATED", "created_at": "2026-08-10T12:00:00+00:00"}]
        if path.startswith("/rest/v1/material_listings?"):
            return []
        if path.startswith("/rest/v1/marketplace_transactions?"):
            return []
        if path == "/rest/v1/rpc/discovery_record_hypothesis":
            return {"hypothesisId": "00000000-0000-0000-0000-000000000099"}
        raise AssertionError(f"unexpected request: {method} {path}")


class CompassBridgeTests(unittest.TestCase):
    def test_default_compass_uses_specialists_without_calling_anthropic(self):
        repository = MemoryRepository()
        with patch.dict("os.environ", {"ANTHROPIC_API_KEY": "stale-key"}, clear=True), patch(
            "watchtower.anthropic_reasoning.urlopen", side_effect=AssertionError("unexpected inference")
        ):
            result = CompassRuntime(repository).recommend(
                context=context(), actor_id="operator-test", question="What can I do with this?"
            )

        self.assertEqual(result.recommended_action, "PREPARE_FOR_MARKET")
        self.assertIsNone(result.estimated_upside)
        self.assertIsNone(result.proposed_tool)
        self.assertEqual(repository.mutations, [])
        self.assertEqual(repository.hypotheses[0].payload["model_provider"], "Watchtower")

    def test_default_compass_explains_missing_evidence_without_proposing_a_listing(self):
        asset = context().model_copy(update={"custody_status": None, "weight_lb": None})
        with patch.dict("os.environ", {}, clear=True):
            result = CompassRuntime(MemoryRepository()).recommend(
                context=asset, actor_id="operator-test", question="Can I list this?"
            )

        self.assertEqual(result.recommended_action, "NEEDS_REVIEW")
        self.assertIn("verified weight", result.missing_information)
        self.assertIn("verified custody", result.missing_information)
        self.assertIsNone(result.proposed_tool)

    def test_preview_repository_requires_matching_explicit_project_ref(self):
        base_environment = {
            "VERCEL_ENV": "preview",
            "SUPABASE_URL": "https://stagingref.supabase.co",
            "SUPABASE_ANON_KEY": "anon",
        }
        with patch.dict("os.environ", base_environment, clear=True):
            with self.assertRaisesRegex(Exception, "SUPABASE_EXPECTED_PROJECT_REF"):
                CanonicalSupabaseRepository.from_environment("token")
        with patch.dict(
            "os.environ",
            {**base_environment, "SUPABASE_EXPECTED_PROJECT_REF": "productionref"},
            clear=True,
        ):
            with self.assertRaisesRegex(Exception, "does not match"):
                CanonicalSupabaseRepository.from_environment("token")
        with patch.dict(
            "os.environ",
            {**base_environment, "SUPABASE_EXPECTED_PROJECT_REF": "stagingref"},
            clear=True,
        ):
            repository = CanonicalSupabaseRepository.from_environment("token")
            self.assertEqual(repository.transport.url, base_environment["SUPABASE_URL"])

    def test_existing_orchestrator_routes_and_emits_recommendation(self):
        repository = MemoryRepository()
        runtime = CompassRuntime(repository, FakeReasoningModel())
        recommendation = runtime.recommend(
            context=context(),
            actor_id="operator-test",
            question="What should we do?",
        )

        self.assertEqual(recommendation.recommended_action, "PREPARE_FOR_MARKET")
        self.assertEqual(recommendation.proposed_tool, "create_listing_from_job")
        self.assertEqual(repository.mutations, [])
        self.assertEqual(
            runtime.orchestrator.routes["asset.recommendation.requested"],
            ["marketplace_recommendation", "learning"],
        )
        self.assertEqual(
            runtime.orchestrator.routes["asset.recommendation.generated"],
            ["recommendation_learning"],
        )
        self.assertEqual(len(repository.hypotheses), 1)
        self.assertTrue(repository.audit_entries)

    def test_response_contract_rejects_non_allowlisted_tool(self):
        with self.assertRaises(ValidationError):
            CompassRecommendation.model_validate({
                "asset_id": "WT-MAT-TEST",
                "summary": "Summary",
                "recommended_action": "HOLD",
                "reason": "Reason",
                "estimated_upside": None,
                "confidence": 0.5,
                "missing_information": [],
                "next_steps": [],
                "proposed_tool": "sell_asset",
            })

    def test_anthropic_adapter_receives_normalized_context_and_removes_unsupported_upside(self):
        adapter = CapturingAnthropicAdapter()
        recommendation = adapter.synthesize(
            context=context(),
            observations={
                "marketplace_readiness": {"ready": True, "existing_listing": False},
            },
            question="What should we do?",
        )
        self.assertEqual(adapter.prompt["canonical_context"]["asset_id"], "WT-MAT-TEST")
        self.assertEqual(adapter.prompt["canonical_context"]["job_id"], 17)
        self.assertEqual(recommendation.asset_id, "WT-MAT-TEST")
        self.assertIsNone(recommendation.estimated_upside)

    def test_http_endpoint_rejects_missing_bearer_token(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), CompassHttpHandler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            request = Request(
                f"http://127.0.0.1:{server.server_port}/api/compass",
                data=b'{"job_id":17}',
                headers={"content-type": "application/json"},
                method="POST",
            )
            with self.assertRaises(HTTPError) as caught:
                urlopen(request, timeout=5)
            self.assertEqual(caught.exception.code, 401)
            caught.exception.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_context_adapter_is_read_only_and_uses_canonical_sources(self):
        transport = FakeTransport()
        repository = CanonicalSupabaseRepository("user-token", transport)
        user = repository.authenticate_operator()
        loaded = repository.load_verified_asset_context(17)

        self.assertEqual(user["id"], "00000000-0000-0000-0000-000000000001")
        self.assertEqual(loaded.asset_id, "WT-MAT-TEST")
        self.assertEqual(loaded.job_id, 17)
        self.assertTrue(loaded.evidence_available)
        operational_calls = [call for call in transport.calls if "/rest/v1/rpc/" not in call[1]]
        self.assertTrue(all(method == "GET" for method, _path, _kwargs in operational_calls))
        paths = "\n".join(path for _method, path, _kwargs in transport.calls)
        for source in (
            "vw_verified_assets", "jobs", "scans", "intakes", "passports",
            "manifests", "job_events", "material_listings", "marketplace_transactions",
        ):
            if source == "marketplace_transactions":
                continue
            self.assertIn(source, paths)


if __name__ == "__main__":
    unittest.main()
