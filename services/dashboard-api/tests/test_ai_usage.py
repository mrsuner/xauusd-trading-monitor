from __future__ import annotations

import asyncio

from dashboard_api.repository import DashboardRepository


class RecordingDatabase:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, object]]] = []

    async def fetch_one(self, sql: str, params: dict[str, object] | None = None) -> dict[str, object]:
        self.calls.append(("one", sql, dict(params or {})))
        return {}

    async def fetch_all(self, sql: str, params: dict[str, object] | None = None) -> list[dict[str, object]]:
        self.calls.append(("all", sql, dict(params or {})))
        return []


def test_ai_usage_applies_parameterized_provider_filter() -> None:
    database = RecordingDatabase()
    repository = DashboardRepository(database, max_page_size=100)

    result = asyncio.run(repository.ai_usage_stats(hours=48, provider=" openai "))

    assert result["hours"] == 48
    assert result["provider"] == "openai"
    assert len(database.calls) == 4
    for _, sql, params in database.calls:
        assert "provider = %(provider)s::text" in sql
        assert params == {"hours": 48, "provider": "openai"}


def test_ai_usage_blank_provider_keeps_all_rows() -> None:
    database = RecordingDatabase()
    repository = DashboardRepository(database, max_page_size=100)

    result = asyncio.run(repository.ai_usage_stats(provider="   "))

    assert result["provider"] is None
    assert all(params["provider"] is None for _, _, params in database.calls)
