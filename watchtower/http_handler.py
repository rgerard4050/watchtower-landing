from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler

from .anthropic_reasoning import AnthropicReasoningError
from .canonical_repository import (
    AuthenticationError,
    AuthorizationError,
    CanonicalRepositoryError,
    CanonicalSupabaseRepository,
)
from .compass_runtime import CompassRuntime, CompassRuntimeError


class CompassHttpHandler(BaseHTTPRequestHandler):
    server_version = "WatchtowerCompassBridge/1"

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def do_GET(self):
        self._json(200, {"status": "ok", "runtime": "Compass Bridge V1"})

    def do_POST(self):
        if not self.path.rstrip("/").endswith("api/compass"):
            return self._json(404, {"error": "Not found."})
        try:
            token = self._bearer_token()
            payload = self._body()
            job_id = int(payload.get("job_id"))
            question = str(
                payload.get("question")
                or "What should we do with this verified asset?"
            ).strip()[:500]
            repository = CanonicalSupabaseRepository.from_environment(token)
            user = repository.authenticate_operator()
            context = repository.load_verified_asset_context(job_id)
            recommendation = CompassRuntime(repository).recommend(
                context=context,
                actor_id=str(user["id"]),
                question=question,
            )
            self._json(200, recommendation.model_dump(mode="json"))
        except (TypeError, ValueError):
            self._json(400, {"error": "job_id must be a canonical numeric Watchtower job ID."})
        except AuthenticationError as error:
            self._json(401, {"error": str(error)})
        except AuthorizationError as error:
            self._json(403, {"error": str(error)})
        except (CanonicalRepositoryError, AnthropicReasoningError, CompassRuntimeError) as error:
            self._json(502, {"error": str(error)})
        except Exception:
            self._json(500, {"error": "Compass could not complete the recommendation."})

    def log_message(self, format, *args):
        # Never log bearer tokens or canonical context payloads.
        super().log_message(format, *args)

    def _bearer_token(self) -> str:
        header = self.headers.get("authorization", "")
        if not header.lower().startswith("bearer "):
            raise AuthenticationError("A Supabase bearer token is required.")
        token = header[7:].strip()
        if not token:
            raise AuthenticationError("A Supabase bearer token is required.")
        return token

    def _body(self) -> dict:
        try:
            size = int(self.headers.get("content-length", "0"))
        except ValueError as error:
            raise ValueError("Invalid content length") from error
        if size <= 0 or size > 16_384:
            raise ValueError("Invalid request body")
        value = json.loads(self.rfile.read(size).decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("Request body must be an object")
        return value

    def _json(self, status: int, value: dict):
        body = json.dumps(value, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _cors_headers(self):
        allowed = os.environ.get("COMPASS_ALLOWED_ORIGIN", "").strip()
        origin = self.headers.get("origin", "")
        if allowed and origin == allowed:
            self.send_header("access-control-allow-origin", allowed)
            self.send_header("vary", "Origin")
            self.send_header("access-control-allow-methods", "POST,OPTIONS")
            self.send_header("access-control-allow-headers", "authorization,content-type")
