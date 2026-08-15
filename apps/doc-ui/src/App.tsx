import { useCallback, useRef, useState } from 'react'
import QQDocEditor from 'qq-doc-clone'
import type { QQDocEditorHandle, QQDocSnapshot } from 'qq-doc-clone'
import type { AgentRunResponse } from '@docagent/doc-agent-bridge'
import { createInitialDocument, type DocumentModel } from '@docagent/doc-tools'
import { AgentChatPanel } from './AgentChatPanel'
import { applyAgentResultsToSnapshot, snapshotToDocument } from './editorAdapter'

function App() {
  const editorRef = useRef<QQDocEditorHandle>(null)
  const documentRef = useRef<DocumentModel>(createInitialDocument())
  const [agentOpen, setAgentOpen] = useState(true)

  const handleDocumentChange = useCallback((snapshot: QQDocSnapshot) => {
    documentRef.current = snapshotToDocument(snapshot, documentRef.current)
  }, [])

  const getCurrentDocument = useCallback(() => {
    const snapshot = editorRef.current?.getSnapshot()
    if (snapshot) documentRef.current = snapshotToDocument(snapshot, documentRef.current)
    return documentRef.current
  }, [])

  const handleAgentResponse = useCallback((response: AgentRunResponse, beforeDocument: DocumentModel) => {
    const editor = editorRef.current
    const snapshot = editor?.getSnapshot()
    if (editor && snapshot && response.results.some((result) => result.changed)) {
      const nextSnapshot = applyAgentResultsToSnapshot(snapshot, beforeDocument, response.commands, response.results)
      editor.setDocument({ content: nextSnapshot.content, title: nextSnapshot.title })
      documentRef.current = snapshotToDocument(nextSnapshot, response.document)
    } else {
      documentRef.current = response.document
    }

    const focusBlockId = response.results.find((result) => typeof result.presentation?.focusBlockId === 'string')?.presentation?.focusBlockId
    if (typeof focusBlockId === 'string') window.setTimeout(() => editor?.focusBlock(focusBlockId), 0)
  }, [])

  return (
    <QQDocEditor
      ref={editorRef}
      agentOpen={agentOpen}
      onAgentOpenChange={setAgentOpen}
      onDocumentChange={handleDocumentChange}
      agentPanel={(
        <AgentChatPanel
          getDocument={getCurrentDocument}
          onClose={() => setAgentOpen(false)}
          onResponse={handleAgentResponse}
        />
      )}
    />
  )
}

export default App
