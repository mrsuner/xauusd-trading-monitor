from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from public_api.app import create_app
from public_api.settings import Settings


class RejectedIngestRepository:
    def __init__(self) -> None:
        self.rejections: list[dict[str, object]] = []

    async def record_rejected_ingest(self, **kwargs: object) -> None:
        self.rejections.append(kwargs)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("path", "ingest_kind"),
    [
        ("/ingest/events", None),
        ("/ingest/raw-items", "raw_item"),
        ("/ingest/subscription-catalog", "subscription_catalog"),
        (f"/ingest/events/{uuid4()}/invalidation", "event_invalidation"),
    ],
)
@pytest.mark.parametrize("body", [b"[]", b"null", b'"text"', b"42", b"{"])
async def test_ingest_rejects_non_object_or_malformed_json(
    monkeypatch: pytest.MonkeyPatch, path: str, ingest_kind: str | None, body: bytes
) -> None:
    monkeypatch.setenv("PUBLIC_DATABASE_URL", "postgresql://qa:qa@localhost:5432/unused")
    app = create_app()
    repository = RejectedIngestRepository()
    app.state.settings = Settings()
    app.state.repository = repository

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(path, content=body, headers={"Idempotency-Key": "bad-request"})

    assert response.status_code == 400
    assert response.json() == {"error": {"code": "invalid_request", "message": "Invalid JSON"}}
    assert len(repository.rejections) == 1
    assert repository.rejections[0]["raw_body"] == body
    assert repository.rejections[0]["error_message"] == "invalid_json"
    assert repository.rejections[0]["idempotency_key"] == "bad-request"
    if ingest_kind is not None:
        assert repository.rejections[0]["ingest_kind"] == ingest_kind
