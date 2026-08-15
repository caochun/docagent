# OAG UI Protocol

The local HTTP bridge exposes OAG's pause/resume semantics as `oag-ui/v1`.
The frontend must keep the same `session_id` for an initial request and every
response to an interaction.

## Start Or Continue A User Turn

```http
POST /api/agent/run
Content-Type: application/json
```

```json
{
  "session_id": "doc-id",
  "message": "Create a launch plan",
  "document": {}
}
```

The bridge consumes OAG `text`, `tool_call`, `tool_result`, `presentation`,
`question`, and `confirmation_required` events. Document commands come only
from `presentation.command` payloads and are executed by `@docagent/doc-tools`.

## Streaming Transport

The UI uses the POST-based SSE endpoints while the JSON endpoints above remain
available for non-streaming clients:

```http
POST /api/agent/run/stream
Accept: text/event-stream
Content-Type: application/json
```

Resume requests use `POST /api/agent/respond/stream` with the same body and
`session_id` rules as `/api/agent/respond`.

Each SSE record has an event name and a single JSON data object. The stream
starts with `ready` and ends with exactly one `result` or `error` event:

```text
event: ready
data: {"protocolVersion":"oag-ui-sse/v1"}

event: text_delta
data: {"delta":"The first text chunk"}

event: tool_call
data: {"name":"doc_set_title","args":{"title":"Weekly report"}}

event: result
data: {"protocolVersion":"oag-ui/v1","status":"completed",...}
```

OAG can begin a new LLM round after a tool call or stop-check retry. In that
case the bridge emits `message_reset` before subsequent `text_delta` events.
The UI must clear only the in-progress assistant text; tool calls and prior
chat turns remain visible. The final `result` payload is authoritative and is
validated and applied exactly like a completed JSON response.

## Completed Response

```json
{
  "protocolVersion": "oag-ui/v1",
  "status": "completed",
  "assistantMessage": "The document is ready.",
  "commands": [],
  "toolCalls": []
}
```

## Ask User

OAG emits a `question` event when the model calls `ask_user`. The agent is then
paused with a pending tool call, and the bridge returns:

```json
{
  "protocolVersion": "oag-ui/v1",
  "status": "input_required",
  "assistantMessage": "Who is the primary audience?",
  "interaction": {
    "type": "ask_user",
    "question": "Who is the primary audience?",
    "options": [
      {"label": "Management", "description": "Focus on decisions and outcomes"},
      {"label": "Engineering", "description": "Focus on implementation detail"}
    ],
    "multiSelect": false
  },
  "commands": [],
  "toolCalls": [{"name": "ask_user", "args": {}}]
}
```

The answer must resume the pending tool call instead of starting a new user
turn:

```http
POST /api/agent/respond
Content-Type: application/json
```

```json
{
  "session_id": "doc-id",
  "answer": "Management"
}
```

The service calls `Agent.confirm_tool(session_id, approved=True, answer=...)`.
OAG writes the answer as the original `ask_user` tool result and continues the
same query loop. The response may complete the task or contain another
`input_required` interaction.

For multi-select questions the UI submits selected labels as one Chinese-list
string, matching OAG's current `answer: str` contract.

## Write Confirmation

When write confirmation is enabled, OAG emits `confirmation_required` and the
bridge returns a `confirmation` interaction. Resume it with:

```json
{
  "session_id": "doc-id",
  "approved": true
}
```

The current document domain disables per-tool write confirmation by default so
an agent can finish a requested editing task without repeated approval. This
does not disable `ask_user`; that control primitive always pauses and resumes
through the protocol above.
