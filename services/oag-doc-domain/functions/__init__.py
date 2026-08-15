"""OAG bindings for DocAgent document tools.

The handlers return presentation payloads. A host service can forward those
payloads to the frontend, where @docagent/doc-tools executes the commands
against the live document model.
"""

from __future__ import annotations

import json
import re
import uuid


class EmptyResolver:
    def query(self, object_type=None, filters=None, limit=None, **kwargs):
        return []

    def count(self, object_type=None, filters=None, **kwargs):
        return 0

    def query_by_id(self, object_type=None, id_value=None, **kwargs):
        return None


def _block_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def _payload(message: str, command: dict | None = None, extra: dict | None = None):
    presentation = {"type": "docagent"}
    if command:
        presentation["command"] = command
    if extra:
        presentation.update(extra)
    return {"message": message, "presentation": presentation}


def _command(name: str, args: dict):
    return {"name": name, "args": args}


def _table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _is_table_separator(line: str) -> bool:
    cells = _table_cells(line)
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells)


def _markdown_blocks(markdown: str) -> list[dict]:
    """Convert the small Markdown subset supported by DocumentModel."""
    lines = markdown.replace("\r\n", "\n").split("\n")
    blocks: list[dict] = []
    index = 0

    while index < len(lines):
        line = lines[index].strip()
        if not line:
            index += 1
            continue

        heading = re.match(r"^(#{1,3})\s+(.+)$", line)
        if heading:
            blocks.append({
                "id": _block_id("heading"),
                "type": "heading",
                "level": len(heading.group(1)),
                "text": heading.group(2).strip(),
            })
            index += 1
            continue

        if line.startswith("|") and index + 1 < len(lines) and _is_table_separator(lines[index + 1]):
            header = _table_cells(line)
            rows = []
            index += 2
            while index < len(lines) and lines[index].strip().startswith("|"):
                row = _table_cells(lines[index])
                rows.append((row + [""] * len(header))[:len(header)])
                index += 1
            blocks.append({"id": _block_id("table"), "type": "table", "header": header, "rows": rows})
            continue

        list_match = re.match(r"^[-*]\s+(?:\[([ xX])\]\s+)?(.+)$", line)
        ordered_match = re.match(r"^\d+[.)]\s+(.+)$", line)
        if list_match or ordered_match:
            kind = "ordered" if ordered_match else ("task" if list_match and list_match.group(1) is not None else "bullet")
            items = []
            while index < len(lines):
                current = lines[index].strip()
                match = re.match(r"^\d+[.)]\s+(.+)$", current) if kind == "ordered" else re.match(r"^[-*]\s+(?:\[[ xX]\]\s+)?(.+)$", current)
                if not match:
                    break
                items.append(match.group(1).strip())
                index += 1
            blocks.append({"id": _block_id("list"), "type": "list", "kind": kind, "items": items})
            continue

        if line.startswith(">"):
            quote_lines = []
            while index < len(lines) and lines[index].strip().startswith(">"):
                quote_lines.append(lines[index].strip()[1:].strip())
                index += 1
            blocks.append({"id": _block_id("quote"), "type": "quote", "text": "\n".join(quote_lines)})
            continue

        paragraph_lines = [line]
        index += 1
        while index < len(lines) and lines[index].strip():
            candidate = lines[index].strip()
            if re.match(r"^(#{1,3})\s+|^[-*]\s+|^\d+[.)]\s+|^>|^\|", candidate):
                break
            paragraph_lines.append(candidate)
            index += 1
        blocks.append({"id": _block_id("paragraph"), "type": "paragraph", "text": " ".join(paragraph_lines)})

    return blocks


def register(registry, repository, ontology):
    registry.register_resolver("document_state", EmptyResolver())
    registry.register_resolver("document_blocks", EmptyResolver())
    registry.register_resolver("document_comments", EmptyResolver())

    def doc_get_document_state():
        return _payload("请前端回传当前文档状态", extra={"request": "document_state"})

    def doc_set_title(title: str):
        return _payload("标题更新工具已生成", _command("doc_set_title", {"title": title}))

    def doc_replace_document(title: str, content_markdown: str):
        blocks = _markdown_blocks(content_markdown)
        if not blocks:
            blocks = [{"id": _block_id("heading"), "type": "heading", "level": 1, "text": title}]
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
