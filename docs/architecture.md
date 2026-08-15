# DocAgent Architecture

## Runtime Flow

This repository starts with a local host application and a shared document tool layer.

```text
User prompt
  -> OagHttpAgentBridge
  -> local OAG HTTP service
  -> OAG Agent + configured LLM
  -> doc_* tool calls / presentation.command
  -> DocCommand[]
  -> @docagent/doc-tools executor
  -> DocumentModel update
  -> UI render
```

`LocalPlanningAgentBridge` remains available for isolated development and tests, but the product UI uses the OAG bridge.
When OAG emits `question`, the UI answers through `/api/agent/respond`; the service
calls `Agent.confirm_tool` and resumes the original query loop instead of creating a new turn.

## Source Boundaries

- `submodules/qq-doc-clone` is the editor/reference implementation. It should stay clean unless a bridge API needs to be added in that repository deliberately.
- `submodules/oag-agent` is the Python agent runtime. It is consumed through ontology/functions and should not contain document-specific code.
- `packages/doc-tools` is the canonical document mutation boundary.
- `packages/doc-agent-bridge` converts agent outputs into document commands.
- `services/oag-doc-domain` is the OAG domain declaration for document tools.

## Tool Design Rules

- Tools operate on structured document blocks, not DOM nodes or button coordinates.
- Tools return explicit success/failure messages and presentation payloads.
- Destructive operations are marked in metadata and should be confirmed before execution.
- The frontend owns the live document state; OAG produces commands.

## Next Integration Step

Expose a bridge API from `qq-doc-clone` that accepts `DocCommand` objects and returns the updated TipTap JSON/HTML. Once that API exists, `apps/doc-ui` can use the real QQ document editor instead of its lightweight document renderer.
