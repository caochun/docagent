from __future__ import annotations

import unittest

from oag.runtime.events import DebugEvent, PresentationEvent, TextEvent

from oag_http_server import AgentEventAccumulator, respond_to_agent, run_agent_request


class FakeAskUserAgent:
    def __init__(self):
        self.pending = False

    def chat_stream_sse(self, message: str, session_id: str):
        self.pending = True
        yield {"type": "tool_call", "name": "ask_user", "args": {
            "question": "主要面向谁？",
            "options": [
                {"label": "管理层", "description": "强调决策与结果"},
                {"label": "研发", "description": "强调实现细节"},
            ],
            "multi_select": False,
        }}
        yield {
            "type": "question",
            "question": "主要面向谁？",
            "options": [{"label": "管理层"}, {"label": "研发"}],
            "multi_select": False,
        }

    def pending_tool_name(self, session_id: str):
        return "ask_user" if self.pending else None

    def confirm_tool(self, session_id: str, approved: bool, answer: str | None = None):
        self.pending = False
        self.last_response = (session_id, approved, answer)
        yield DebugEvent(stage="request", content="resume")
        yield PresentationEvent(name="doc_set_title", payload={
            "command": {"name": "doc_set_title", "args": {"title": "管理层周报"}},
        })
        yield TextEvent(content="已按管理层视角完成。")


class OagHttpProtocolTest(unittest.TestCase):
    def test_stream_emits_deltas_and_resets_superseded_text(self):
        accumulator = AgentEventAccumulator()
        emitted = []
        events = [
            TextEvent(content="我先检查文档。"),
            DebugEvent(stage="request", content="tool follow-up"),
            {"type": "tool_call", "name": "doc_set_title", "args": {"title": "周报"}},
            PresentationEvent(name="doc_set_title", payload={
                "command": {"name": "doc_set_title", "args": {"title": "周报"}},
            }),
            TextEvent(content="标题已更新"),
            TextEvent(content="。"),
        ]

        for event in events:
            emitted.extend(accumulator.consume(event))

        self.assertEqual([name for name, _payload in emitted], [
            "text_delta", "message_reset", "tool_call", "text_delta", "text_delta",
        ])
        self.assertEqual(emitted[0][1]["delta"], "我先检查文档。")
        self.assertEqual(emitted[-1][1]["delta"], "。")
        response = accumulator.response()
        self.assertEqual(response["assistantMessage"], "标题已更新。")
        self.assertEqual(response["commands"][0]["name"], "doc_set_title")

    def test_ask_user_pauses_and_answer_resumes_same_session(self):
        agent = FakeAskUserAgent()

        initial = run_agent_request(agent, "写一份周报", {"id": "doc-1"}, "doc-1")

        self.assertEqual(initial["protocolVersion"], "oag-ui/v1")
        self.assertEqual(initial["status"], "input_required")
        self.assertEqual(initial["interaction"]["type"], "ask_user")
        self.assertEqual(initial["interaction"]["question"], "主要面向谁？")
        self.assertEqual(initial["toolCalls"][0]["name"], "ask_user")

        resumed = respond_to_agent(agent, "doc-1", "管理层", None)

        self.assertEqual(agent.last_response, ("doc-1", True, "管理层"))
        self.assertEqual(resumed["status"], "completed")
        self.assertEqual(resumed["assistantMessage"], "已按管理层视角完成。")
        self.assertEqual(resumed["commands"][0]["name"], "doc_set_title")

    def test_response_requires_pending_interaction(self):
        agent = FakeAskUserAgent()

        with self.assertRaisesRegex(ValueError, "没有等待处理"):
            respond_to_agent(agent, "doc-1", "管理层", None)


if __name__ == "__main__":
    unittest.main()
