from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from . import model_tasks
from .model_transport import ChatCompletionTransport
from .models import AIModelCallUsage, AuxiliaryModelResponse, ModelResponse, NormalizedItem, RawItem, SourceMetadata
from .taxonomy import TaxonomyContext
from .usage import build_model_call_usage
from .token_budget import RequestTokenBudget


class OpenAIClient:
    """Direct OpenAI chat-completions client.

    Kept separate from the OpenRouter adapter so no OpenRouter headers,
    provider routing, or pricing caps leak into a direct OpenAI request.
    """

    def __init__(
        self,
        *,
        provider: str,
        base_url: str,
        api_key: str | None,
        model: str,
        timeout_seconds: float,
        response_format: str = "json_schema",
        reasoning_effort: str | None = None,
        translation_output_languages: tuple[str, ...] = ("zh-Hant", "en"),
        translation_language_labels: dict[str, str] | None = None,
        translation_require_all_languages: bool = True,
        max_input_tokens: int = 16000,
        max_output_tokens: int = 10000,
        summary_output_tokens: int = 1500,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("OPENAI_API_KEY is required for the OpenAI provider")
        if not model or not model.strip():
            raise ValueError("an explicit OpenAI model is required for the selected layer")
        normalized_model = model.strip()
        if "/" in normalized_model:
            raise ValueError("OPENAI model names must be bare (no provider prefix)")
        url = urlsplit(base_url)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.query or url.fragment or url.port not in {None, 443}):
            raise ValueError("OPENAI_BASE_URL must be an explicit https endpoint without credentials")
        if response_format not in {"none", "json_object", "json_schema", "text"}:
            raise ValueError("OPENAI_MODEL_RESPONSE_FORMAT must be one of: json_object, json_schema, none, text")
        self.provider = provider
        self.api_provider = "openai"
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key.strip()
        self.model = normalized_model
        self.timeout_seconds = timeout_seconds
        self.response_format = response_format
        self.reasoning_effort = reasoning_effort
        self.max_input_tokens = max_input_tokens
        self.max_output_tokens = max_output_tokens
        self.summary_output_tokens = summary_output_tokens
        self.output_token_field = "max_completion_tokens"
        self.translation_output_languages = translation_output_languages
        self.translation_language_labels = translation_language_labels or {}
        self.translation_require_all_languages = translation_require_all_languages
        self.transport = ChatCompletionTransport(
            base_url=self.base_url, api_key=self.api_key, timeout_seconds=self.timeout_seconds,
            provider=self.provider, api_provider=self.api_provider, model=self.model, extra_headers={},
        )

    async def classify(self, raw_item: RawItem, source: SourceMetadata, normalized: NormalizedItem,
                       *, taxonomy_context: TaxonomyContext | None = None,
                       domain_modules: list[str] | None = None, enabled_domain_keys: list[str] | None = None,
                       token_budget: RequestTokenBudget | None = None) -> ModelResponse:
        return await model_tasks.classify(self, raw_item, source, normalized, taxonomy_context=taxonomy_context,
                                          domain_modules=domain_modules, enabled_domain_keys=enabled_domain_keys,
                                          token_budget=token_budget)

    async def summarize_and_translate(self, raw_item: RawItem, source: SourceMetadata, normalized: NormalizedItem,
                                     *, full_translation_required: bool = True, input_text: str | None = None,
                                     truncated: bool = False, taxonomy_context: TaxonomyContext | None = None,
                                     script_repair_fields: tuple[str, ...] = (),
                                     token_budget: RequestTokenBudget | None = None) -> AuxiliaryModelResponse:
        return await model_tasks.summarize_and_translate(self, raw_item, source, normalized,
            full_translation_required=full_translation_required, input_text=input_text, truncated=truncated,
            taxonomy_context=taxonomy_context, script_repair_fields=script_repair_fields, token_budget=token_budget)

    async def _post_chat_completions(self, payload: dict[str, Any], *, ai_layer: str, request_kind: str) -> dict[str, Any]:
        return await self.transport.post(payload, ai_layer=ai_layer, request_kind=request_kind)

    def _build_usage(self, **kwargs: Any) -> AIModelCallUsage:
        return build_model_call_usage(route_name=self.provider, api_provider=self.api_provider, model=self.model,
                                      response_format=self.response_format, **kwargs)

    def _prepare_payload(self, payload: dict[str, Any], schema_response_format: dict[str, Any], *, ai_layer: str) -> None:
        # OpenAI reasoning models reject temperature; the direct API has no
        # OpenRouter provider routing or reasoning object.
        payload.pop("temperature", None)
        if self.response_format == "json_object":
            payload["response_format"] = {"type": "json_object"}
        elif self.response_format == "json_schema":
            payload["response_format"] = schema_response_format
        elif self.response_format == "text":
            payload["response_format"] = {"type": "text"}
        if self.reasoning_effort and self.reasoning_effort != "none":
            payload["reasoning_effort"] = self.reasoning_effort

    def _extract_content(self, body: dict[str, Any]) -> str:
        choice = body["choices"][0]
        message = choice["message"]
        refusal = message.get("refusal")
        if isinstance(refusal, str) and refusal.strip():
            raise ValueError("OpenAI response was refused")
        finish_reason = choice.get("finish_reason")
        if finish_reason == "length":
            raise ValueError("OpenAI response was truncated by max_completion_tokens")
        if finish_reason not in {None, "stop"}:
            raise ValueError(f"incomplete OpenAI response: finish_reason={finish_reason}")
        # reasoning content is never the answer.
        content = message.get("content")
        if isinstance(content, list):
            content = "".join(
                part.get("text", "")
                for part in content
                if isinstance(part, dict)
                and part.get("type") in {"text", "output_text"}
                and isinstance(part.get("text"), str)
            )
        if not isinstance(content, str) or not content.strip():
            raise ValueError("missing OpenAI final answer")
        return content
