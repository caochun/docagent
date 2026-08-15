"""Minimal OAG DocAgent runner.

Usage:
  PYTHONPATH=submodules/oag-agent python services/run_oag_doc_agent.py "生成一份项目方案"
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from openai import OpenAI

from oag.agent import Agent
from oag.harness import Harness
from oag.ontology.loader import load_domain
from oag.runtime import HarnessConfig


def _env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _llm_extra_body() -> dict[str, object]:
    if not _env_bool("LLM_DISABLE_REASONING"):
        return {}
    return {
        "reasoning": {"enabled": False},
        "enable_reasoning": False,
    }


def main() -> int:
    message = sys.argv[1] if len(sys.argv) > 1 else "生成一份项目方案"
    root = Path(__file__).resolve().parents[1]
    ontology, repository, registry = load_domain(root / "services" / "oag-doc-domain")
    client = OpenAI(
        base_url=os.getenv("LLM_API_URL") or os.getenv("OPENAI_BASE_URL", "http://localhost:8000/v1"),
        api_key=os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY", "dummy"),
    )
    model = os.getenv("LLM_MODEL") or os.getenv("OPENAI_MODEL", "your-model")
    disable_reasoning = _env_bool("LLM_DISABLE_REASONING")
    harness = Harness(
        ontology=ontology,
        repository=repository,
        registry=registry,
        llm_client=client,
        model=model,
        config=HarnessConfig(
            enable_write_confirmation=True,
            llm_extra_body=_llm_extra_body(),
            runtime_context={"host": "docagent", "document_state_owner": "frontend"},
            append_system_prompt=(
                "工具返回 presentation.command 后，告诉宿主应用执行该命令。"
                + (" 不要输出推理过程或 reasoning 内容。" if disable_reasoning else "")
            ),
        ),
    )
    agent = Agent(harness, client, model=model, db_dir=str(root / ".oag_data"))
    for event in agent.chat_stream_sse(message, session_id=os.getenv("DOCAGENT_SESSION_ID", "demo")):
        print(event)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
