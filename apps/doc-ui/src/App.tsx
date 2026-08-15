import { useMemo, useState } from 'react'
import {
  OagHttpAgentBridge,
  type AgentRunResponse,
} from '@docagent/doc-agent-bridge'
import {
  DOC_TOOL_DEFINITIONS,
  applyDocCommand,
  createBlockId,
  createInitialDocument,
  documentToMarkdown,
  getDocumentOutline,
  type DocBlock,
  type DocCommand,
  type DocumentModel,
} from '@docagent/doc-tools'
import {
  Bot,
  Braces,
  CheckCircle2,
  FileText,
  Heading1,
  ListTree,
  Plus,
  Search,
  Send,
  Sparkles,
  Table2,
  Trash2,
  WandSparkles,
} from 'lucide-react'

const STORAGE_KEY = 'docagent-document-v1'

type LogItem = {
  id: string
  message: string
  response?: AgentRunResponse
  role: 'agent' | 'system' | 'user'
}

function loadDocument() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) return JSON.parse(stored) as DocumentModel
  } catch {
    // Ignore invalid local state.
  }
  return createInitialDocument()
}

function App() {
  const bridge = useMemo(() => new OagHttpAgentBridge(
    import.meta.env.VITE_OAG_AGENT_URL || 'http://127.0.0.1:5181/api/agent/run',
    'doc-ui',
  ), [])
  const [document, setDocument] = useState(loadDocument)
  const [logs, setLogs] = useState<LogItem[]>([{ id: 'hello', role: 'system', message: '文档工具总线已就绪。输入需求后，智能体会通过结构化工具修改文档。' }])
  const [prompt, setPrompt] = useState('生成一份新品发布会执行方案')
  const [running, setRunning] = useState(false)
  const [selectedBlockId, setSelectedBlockId] = useState(document.blocks[0]?.id || '')

  const outline = getDocumentOutline(document)
  const selectedBlock = document.blocks.find((block) => block.id === selectedBlockId)

  const persist = (next: DocumentModel) => {
    setDocument(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }

  const executeCommand = (command: DocCommand) => {
    const result = applyDocCommand(document, command)
    persist(result.document)
    setLogs((current) => [{ id: createBlockId('log'), role: 'agent', message: result.message }, ...current])
  }

  const runAgent = async () => {
    if (!prompt.trim() || running) return
    setRunning(true)
    const message = prompt.trim()
    setLogs((current) => [{ id: createBlockId('log'), role: 'user', message }, ...current])
    try {
      const response = await bridge.run({ document, message, sessionId: document.id })
      persist(response.document)
      setLogs((current) => [{ id: createBlockId('log'), role: 'agent', message: response.assistantMessage, response }, ...current])
      const focused = response.results.find((result) => result.presentation?.focusBlockId)?.presentation?.focusBlockId
      if (typeof focused === 'string') setSelectedBlockId(focused)
    } catch (error) {
      const detail = error instanceof Error ? error.message : '未知错误'
      setLogs((current) => [{
        id: createBlockId('log'),
        role: 'system',
        message: `智能体执行失败：${detail}`,
      }, ...current])
    } finally {
      setRunning(false)
    }
  }

  const updateBlockText = (block: DocBlock, text: string) => {
    executeCommand({ name: 'doc_update_block', args: { blockId: block.id, patch: { text } } })
  }

  const resetDocument = () => {
    const next = createInitialDocument()
    persist(next)
    setSelectedBlockId(next.blocks[0]?.id || '')
    setLogs((current) => [{ id: createBlockId('log'), role: 'system', message: '已重置为初始文档。' }, ...current])
  }

  return (
    <div className="docagent-app">
      <header className="topbar">
        <div className="brand"><Sparkles size={22} /><span>DocAgent</span></div>
        <div className="submodule-pills"><span>qq-doc-clone submodule</span><span>oag-agent submodule</span></div>
      </header>

      <main className="workspace">
        <aside className="left-panel">
          <section className="panel-section">
            <h2><ListTree size={17} /> 大纲</h2>
            {outline.map((item) => (
              <button className={selectedBlockId === item.blockId ? 'is-active' : ''} key={item.blockId} style={{ paddingLeft: 10 + item.level * 10 }} type="button" onClick={() => setSelectedBlockId(item.blockId)}>{item.text}</button>
            ))}
          </section>
          <section className="panel-section">
            <h2><Braces size={17} /> 文档工具</h2>
            <button type="button" onClick={() => executeCommand({ name: 'doc_insert_block', args: { afterBlockId: selectedBlockId, block: { id: createBlockId('heading'), type: 'heading', level: 2, text: '新标题' } } })}><Heading1 size={16} /> 插入标题</button>
            <button type="button" onClick={() => executeCommand({ name: 'doc_insert_block', args: { afterBlockId: selectedBlockId, block: { id: createBlockId('paragraph'), type: 'paragraph', text: '新的正文段落。' } } })}><Plus size={16} /> 插入段落</button>
            <button type="button" onClick={() => executeCommand({ name: 'doc_insert_table', args: { afterBlockId: selectedBlockId, columns: 4, rows: 3, title: '执行表' } })}><Table2 size={16} /> 插入表格</button>
            <button type="button" onClick={() => executeCommand({ name: 'doc_search_document', args: { query: selectedBlock?.type === 'heading' ? selectedBlock.text : document.title } })}><Search size={16} /> 搜索当前主题</button>
            <button type="button" onClick={resetDocument}><Trash2 size={16} /> 重置文档</button>
          </section>
        </aside>

        <section className="document-stage">
          <div className="paper-toolbar">
            <input value={document.title} onChange={(event) => executeCommand({ name: 'doc_set_title', args: { title: event.target.value } })} />
            <button type="button" onClick={() => navigator.clipboard.writeText(documentToMarkdown(document))}><FileText size={16} /> 复制 Markdown</button>
          </div>
          <article className="paper">
            {document.blocks.map((block) => <DocumentBlockView block={block} key={block.id} selected={selectedBlockId === block.id} onSelect={setSelectedBlockId} onTextChange={updateBlockText} />)}
          </article>
        </section>

        <aside className="agent-panel">
          <section className="agent-card prompt-card">
            <h2><Bot size={18} /> 用户需求</h2>
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                void runAgent()
              }
            }} placeholder="例如：帮我生成一份项目方案，并加入执行表" />
            <button type="button" disabled={running} onClick={runAgent}><Send size={16} /> {running ? '执行中' : '让智能体调用工具'}</button>
          </section>
          <section className="agent-card">
            <h2><WandSparkles size={18} /> 工具调用记录</h2>
            <div className="log-list">
              {logs.map((log) => <LogItemView item={log} key={log.id} />)}
            </div>
          </section>
          <section className="agent-card tools-card">
            <h2><CheckCircle2 size={18} /> 已建模工具</h2>
            <div className="tool-list">
              {DOC_TOOL_DEFINITIONS.map((tool) => <span key={tool.name}>{tool.name}</span>)}
            </div>
          </section>
        </aside>
      </main>
    </div>
  )
}

function DocumentBlockView({ block, selected, onSelect, onTextChange }: {
  block: DocBlock
  onSelect: (blockId: string) => void
  onTextChange: (block: DocBlock, text: string) => void
  selected: boolean
}) {
  const common = { className: selected ? 'is-selected' : '', onClick: () => onSelect(block.id) }
  if (block.type === 'heading') {
    const Tag = block.level === 1 ? 'h1' : block.level === 2 ? 'h2' : 'h3'
    return <Tag {...common} contentEditable suppressContentEditableWarning onBlur={(event) => onTextChange(block, event.currentTarget.textContent || '')}>{block.text}</Tag>
  }
  if (block.type === 'paragraph') return <p {...common} contentEditable suppressContentEditableWarning onBlur={(event) => onTextChange(block, event.currentTarget.textContent || '')}>{block.text}</p>
  if (block.type === 'quote') return <blockquote {...common}>{block.text}</blockquote>
  if (block.type === 'list') {
    const ListTag = block.kind === 'ordered' ? 'ol' : 'ul'
    return <ListTag {...common}>{block.items.map((item, index) => <li key={`${block.id}-${index}`}>{block.kind === 'task' && <input type="checkbox" readOnly />}<span>{item}</span></li>)}</ListTag>
  }
  return (
    <table {...common}>
      <thead><tr>{block.header.map((cell, index) => <th key={`${block.id}-h-${index}`}>{cell}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, rowIndex) => <tr key={`${block.id}-r-${rowIndex}`}>{row.map((cell, cellIndex) => <td key={`${block.id}-${rowIndex}-${cellIndex}`}>{cell || ' '}</td>)}</tr>)}</tbody>
    </table>
  )
}

function LogItemView({ item }: { item: LogItem }) {
  return (
    <article className={`log-item ${item.role}`}>
      <p>{item.message}</p>
      {item.response && <div className="tool-call-chips"><span>{item.response.source === 'oag' ? 'OAG agent' : 'Local planner'}</span>{item.response.toolCalls.map((call, index) => <span key={`${call.name}-${index}`}>{call.name}</span>)}</div>}
    </article>
  )
}

export default App
