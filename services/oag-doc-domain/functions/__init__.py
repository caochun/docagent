"""OAG bindings for DocAgent document tools.

The handlers return presentation payloads. A host service can forward those
payloads to the frontend, where @docagent/doc-tools executes the commands
against the live document model.
"""

from __future__ import annotations

import json
import time


class EmptyResolver:
    def query(self, object_type=None, filters=None, limit=None, **kwargs):
        return []

    def count(self, object_type=None, filters=None, **kwargs):
        return 0

    def query_by_id(self, object_type=None, id_value=None, **kwargs):
        return None


def _block_id(prefix: str) -> str:
    return f"{prefix}-{int(time.time() * 1000)}"


def _payload(message: str, command: dict | None = None, extra: dict | None = None):
    presentation = {"type": "docagent"}
    if command:
        presentation["command"] = command
    if extra:
        presentation.update(extra)
    return {"message": message, "presentation": presentation}


def _command(name: str, args: dict):
    return {"name": name, "args": args}


def register(registry, repository, ontology):
    registry.register_resolver("document_state", EmptyResolver())
    registry.register_resolver("document_blocks", EmptyResolver())
    registry.register_resolver("document_comments", EmptyResolver())

    def doc_get_document_state():
        return _payload("请前端回传当前文档状态", extra={"request": "document_state"})

    def doc_set_title(title: str):
        return _payload("标题更新工具已生成", _command("doc_set_title", {"title": title}))

    def doc_replace_document(title: str = "智能文档初稿", brief: str = ""):
        blocks = [
            {"id": _block_id("heading"), "type": "heading", "level": 1, "text": title},
            {"id": _block_id("paragraph"), "type": "paragraph", "text": f"本文档根据需求生成：{brief or title}"},
            {"id": _block_id("heading"), "type": "heading", "level": 2, "text": "目标"},
            {"id": _block_id("paragraph"), "type": "paragraph", "text": "明确目标读者、核心问题和交付标准。"},
            {"id": _block_id("heading"), "type": "heading", "level": 2, "text": "执行计划"},
            {"id": _block_id("list"), "type": "list", "kind": "bullet", "items": ["梳理背景", "形成方案", "确认下一步"]},
        ]
        return _payload("全文替换工具已生成", _command("doc_replace_document", {"title": title, "blocks": blocks}))

    def doc_insert_block(block_type: str, text: str, after_block_id: str = ""):
        block = {"id": _block_id(block_type or "block"), "type": block_type or "paragraph", "text": text}
        if block["type"] == "heading":
            block["level"] = 2
        return _payload("插入块工具已生成", _command("doc_insert_block", {"afterBlockId": after_block_id or None, "block": block}))

    def doc_update_block(block_id: str, text: str):
        return _payload("更新块工具已生成", _command("doc_update_block", {"blockId": block_id, "patch": {"text": text}}))

    def doc_delete_block(block_id: str):
        return _payload("删除块工具已生成", _command("doc_delete_block", {"blockId": block_id}))

    def doc_insert_table(columns: int = 4, rows: int = 4, title: str = "执行清单"):
        return _payload("插入表格工具已生成", _command("doc_insert_table", {"columns": columns, "rows": rows, "title": title}))

    def doc_add_comment(block_id: str, text: str):
        return _payload("添加批注工具已生成", _command("doc_add_comment", {"blockId": block_id, "text": text}))

    def doc_search_document(query: str):
        return _payload("搜索工具已生成", _command("doc_search_document", {"query": query}))

    for name, fn in list(locals().items()):
        if name.startswith("doc_"):
            registry.register(name, fn, ontology.functions[name])
