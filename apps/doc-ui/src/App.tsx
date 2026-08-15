import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  OagHttpAgentBridge,
  type AgentInteraction,
  type AgentRunResponse,
} from '@docagent/doc-agent-bridge'
import {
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
  Check,
  FileText,
  Heading1,
  ListTree,
  LoaderCircle,
  Plus,
  Search,
  Send,
  Sparkles,
  Table2,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'

const STORAGE_KEY = 'docagent-document-v1'

type ChatMessage = {
  content: string
  id: string
  response?: AgentRunResponse
  role: 'assistant' | 'system' | 'user'
}

const INITIAL_MESSAGES: ChatMessage[] = [
  { id: 'hello', role: 'assistant', content: '你好，需要我处理什么？' },
]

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
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES)
  const [pendingInteraction, setPendingInteraction] = useState<AgentInteraction>()
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [selectedAnswers, setSelectedAnswers] = useState<string[]>([])
  const [selectedBlockId, setSelectedBlockId] = useState(document.blocks[0]?.id || '')
  const chatEndRef = useRef<HTMLDivElement>(null)

  const outline = getDocumentOutline(document)
  const selectedBlock = document.blocks.find((block) => block.id === selectedBlockId)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, pendingInteraction, running])

  const persist = (next: DocumentModel) => {
    setDocument(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }

  const executeCommand = (command: DocCommand) => {
    const result = applyDocCommand(document, command)
    persist(result.document)
  }

  const applyAgentResponse = (response: AgentRunResponse) => {
    persist(response.document)
    setPendingInteraction(response.interaction)
    setSelectedAnswers([])
    setMessages((current) => [...current, {
      content: response.assistantMessage,
      id: createBlockId('message'),
      response,
      role: 'assistant',
    }])
    const focused = response.results.find((result) => result.presentation?.focusBlockId)?.presentation?.focusBlockId
    if (typeof focused === 'string') setSelectedBlockId(focused)
  }

  const appendFailure = (error: unknown) => {
    const detail = error instanceof Error ? error.message : '未知错误'
    setMessages((current) => [...current, {
      content: `智能体执行失败：${detail}`,
      id: createBlockId('message'),
      role: 'system',
    }])
  }

  const runAgent = async (message: string) => {
    if (!message.trim() || running) return
    setRunning(true)
    setMessages((current) => [...current, { content: message.trim(), id: createBlockId('message'), role: 'user' }])
    try {
      applyAgentResponse(await bridge.run({ document, message: message.trim(), sessionId: document.id }))
    } catch (error) {
      appendFailure(error)
    } finally {
      setRunning(false)
    }
  }

  const answerAgent = async (answer: string) => {
    if (!answer.trim() || running || !bridge.respond) return
    setRunning(true)
    setMessages((current) => [...current, { content: answer.trim(), id: createBlockId('message'), role: 'user' }])
    try {
      applyAgentResponse(await bridge.respond({ answer: answer.trim(), document, sessionId: document.id }))
    } catch (error) {
      appendFailure(error)
    } finally {
      setRunning(false)
    }
  }

  const confirmAgent = async (approved: boolean) => {
    if (running || !bridge.respond) return
    setRunning(true)
    setMessages((current) => [...current, {
      content: approved ? '确认执行' : '取消操作',
      id: createBlockId('message'),
      role: 'user',
    }])
    try {
      applyAgentResponse(await bridge.respond({ approved, document, sessionId: document.id }))
    } catch (error) {
      appendFailure(error)
    } finally {
      setRunning(false)
    }
  }

  const submitChat = () => {
    const message = prompt.trim()
    if (!message || running || pendingInteraction?.type === 'confirmation') return
    setPrompt('')
    if (pendingInteraction?.type === 'ask_user') void answerAgent(message)
    else void runAgent(message)
  }

  const updateBlockText = (block: DocBlock, text: string) => {
    executeCommand({ name: 'doc_update_block', args: { blockId: block.id, patch: { text } } })
  }

  const resetDocument = () => {
    const next = createInitialDocument()
    persist(next)
    setSelectedBlockId(next.blocks[0]?.id || '')
    setPendingInteraction(undefined)
    setSelectedAnswers([])
    setMessages((current) => [...current, { content: '文档已重置。', id: createBlockId('message'), role: 'system' }])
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
          <section className="chat-panel">
            <header className="chat-header">
              <div className="chat-agent"><span className="chat-agent-icon"><Bot size={18} /></span><div><strong>文档智能体</strong><span><i className={running ? 'is-busy' : ''} />{running ? '正在处理' : pendingInteraction ? '等待回复' : '在线'}</span></div></div>
            </header>
            <div className="chat-thread">
              {messages.map((message) => <ChatMessageView item={message} key={message.id} />)}
              {running && <div className="typing-indicator"><LoaderCircle size={15} /><span>正在处理</span></div>}
              {pendingInteraction && !running && <InteractionControls
                interaction={pendingInteraction}
                selectedAnswers={selectedAnswers}
                onAnswer={(answer) => void answerAgent(answer)}
                onConfirm={(approved) => void confirmAgent(approved)}
                onToggleAnswer={(answer) => setSelectedAnswers((current) => current.includes(answer) ? current.filter((item) => item !== answer) : [...current, answer])}
              />}
              <div ref={chatEndRef} />
            </div>
            <footer className="chat-composer">
              <textarea
                aria-label="输入消息"
                disabled={running || pendingInteraction?.type === 'confirmation'}
                placeholder={pendingInteraction?.type === 'ask_user' ? '回复智能体' : '输入消息'}
                rows={2}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    submitChat()
                  }
                }}
              />
              <button aria-label="发送" disabled={!prompt.trim() || running || pendingInteraction?.type === 'confirmation'} title="发送" type="button" onClick={submitChat}><Send size={17} /></button>
            </footer>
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

function ChatMessageView({ item }: { item: ChatMessage }) {
  return (
    <article className={`chat-message ${item.role}`}>
      <div className="message-bubble"><Markdown remarkPlugins={[remarkGfm]}>{item.content}</Markdown></div>
      {item.response && item.response.toolCalls.length > 0 && <div className="tool-call-chips"><Wrench size={12} />{item.response.toolCalls.map((call, index) => <span key={`${call.name}-${index}`}>{call.name}</span>)}</div>}
    </article>
  )
}

function InteractionControls({ interaction, selectedAnswers, onAnswer, onConfirm, onToggleAnswer }: {
  interaction: AgentInteraction
  onAnswer: (answer: string) => void
  onConfirm: (approved: boolean) => void
  onToggleAnswer: (answer: string) => void
  selectedAnswers: string[]
}) {
  if (interaction.type === 'confirmation') {
    return (
      <div className="interaction-controls confirmation-controls">
        <button className="confirm-action" type="button" onClick={() => onConfirm(true)}><Check size={15} /> 确认执行</button>
        <button type="button" onClick={() => onConfirm(false)}><X size={15} /> 取消</button>
      </div>
    )
  }

  if (!interaction.options.length) return null
  return (
    <div className="interaction-controls question-options">
      {interaction.options.map((option, index) => {
        const selected = selectedAnswers.includes(option.label)
        return (
          <button className={selected ? 'is-selected' : ''} key={`${option.label}-${index}`} type="button" onClick={() => interaction.multiSelect ? onToggleAnswer(option.label) : onAnswer(option.label)}>
            <span>{option.label}</span>
            {option.description && <small>{option.description}</small>}
            {interaction.multiSelect && selected && <Check size={15} />}
          </button>
        )
      })}
      {interaction.multiSelect && <button className="submit-selection" disabled={!selectedAnswers.length} type="button" onClick={() => onAnswer(selectedAnswers.join('、'))}><Check size={15} /> 提交选择</button>}
    </div>
  )
}

export default App
