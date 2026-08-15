"""Minimal OAG DocAgent runner.

Usage:
  PYTHONPATH=submodules/oag-agent python services/run_oag_doc_agent.py "生成一份项目方案"
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any

try:
    from openai import OpenAI
    from oag.agent import Agent
    from oag.harness import Harness
    from oag.ontology.loader import load_domain
    from oag.runtime import HarnessConfig
except ModuleNotFoundError as exc:  # The HTTP server reports this without crashing at import time.
    OpenAI = None  # type: ignore[assignment,misc]
    Agent = Any  # type: ignore[assignment,misc]
    _IMPORT_ERROR: ModuleNotFoundError | None = exc
else:
    _IMPORT_ERROR = None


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


def load_project_env(root: Path | None = None) -> Path:
    project_root = root or Path(__file__).resolve().parents[1]
    env_path = project_root / ".env"
    if not env_path.exists():
        return project_root
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        name = name.strip()
        value = value.strip().strip('"').strip("'")
        if name:
            os.environ.setdefault(name, value)
    return project_root


def create_agent(root: Path | None = None) -> Agent:
    project_root = load_project_env(root)
    if _IMPORT_ERROR is not None or OpenAI is None:
        raise RuntimeError(
            "OAG Python dependencies are not installed. Run `npm run setup:agent` first."
        ) from _IMPORT_ERROR

    api_key = os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError("LLM_API_KEY is not configured in .env")

    ontology, repository, registry = load_domain(project_root / "services" / "oag-doc-domain")
    client = OpenAI(
        base_url=os.getenv("LLM_API_URL") or os.getenv("OPENAI_BASE_URL", "http://localhost:8000/v1"),
        api_key=api_key,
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
            enable_write_confirmation=_env_bool("OAG_ENABLE_WRITE_CONFIRMATION", False),
            llm_extra_body=_llm_extra_body(),
            runtime_context={"host": "docagent", "document_state_owner": "frontend"},
            append_system_prompt=(
                "当前文档状态会附在每条用户需求中。请直接根据最新状态工作。"
                "文档修改必须调用 doc_* 工具；工具生成的前端命令由宿主应用立即执行。"
                "完成用户要求需要多个工具时，请连续调用，直到任务完整完成。"
                + (" 不要输出推理过程或 reasoning 内容。" if disable_reasoning else "")
            ),
        ),
    )
    return Agent(harness, client, model=model, db_dir=str(project_root / ".oag_data"))


def main() -> int:
    message = sys.argv[1] if len(sys.argv) > 1 else "生成一份项目方案"
    agent = create_agent()
    for event in agent.chat_stream_sse(message, session_id=os.getenv("DOCAGENT_SESSION_ID", "demo")):
        print(event)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
