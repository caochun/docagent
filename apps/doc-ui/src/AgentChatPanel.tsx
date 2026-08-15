import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  OagHttpAgentBridge,
  type AgentInteraction,
  type AgentRunResponse,
  type AgentStreamEvent,
  type AgentToolCall,
} from '@docagent/doc-agent-bridge'
import { createBlockId, type DocumentModel } from '@docagent/doc-tools'
import { Bot, Check, LoaderCircle, Send, Wrench, X } from 'lucide-react'

type ChatMessage = {
  content: string
  id: string
  response?: AgentRunResponse
  role: 'assistant' | 'system' | 'user'
  streaming?: boolean
  toolCalls?: AgentToolCall[]
}

type AgentChatPanelProps = {
  getDocument: () => DocumentModel
  onClose: () => void
  onResponse: (response: AgentRunResponse, beforeDocument: DocumentModel) => void
}

const INITIAL_MESSAGES: ChatMessage[] = [
  { id: 'hello', role: 'assistant', content: '你好，需要我协助处理什么？' },
]

export function AgentChatPanel({ getDocument, onClose, onResponse }: AgentChatPanelProps) {
  const bridge = useMemo(() => new OagHttpAgentBridge(
    import.meta.env.VITE_OAG_AGENT_URL || 'http://127.0.0.1:5181/api/agent/run',
    'doc-ui',
  ), [])
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES)
  const [pendingInteraction, setPendingInteraction] = useState<AgentInteraction>()
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [hasStreamingContent, setHasStreamingContent] = useState(false)
  const [selectedAnswers, setSelectedAnswers] = useState<string[]>([])
  const chatEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: running ? 'auto' : 'smooth', block: 'end' })
  }, [messages, pendingInteraction, running])

  const applyAgentResponse = (response: AgentRunResponse, beforeDocument: DocumentModel, messageId: string) => {
    onResponse(response, beforeDocument)
    setPendingInteraction(response.interaction)
    setSelectedAnswers([])
    setMessages((current) => current.map((message) => message.id === messageId ? {
      ...message,
      content: response.assistantMessage,
      response,
      streaming: false,
      toolCalls: response.toolCalls,
    } : message))
  }

  const appendFailure = (error: unknown, messageId: string) => {
    const detail = error instanceof Error ? error.message : '未知错误'
    setMessages((current) => [
      ...current.map((message) => message.id === messageId ? { ...message, streaming: false } : message),
      { content: `智能体执行失败：${detail}`, id: createBlockId('message'), role: 'system' },
    ])
  }

  const appendTurn = (userContent: string) => {
    const messageId = createBlockId('message')
    setHasStreamingContent(false)
    setMessages((current) => [
      ...current,
      { content: userContent, id: createBlockId('message'), role: 'user' },
      { content: '', id: messageId, role: 'assistant', streaming: true, toolCalls: [] },
    ])
    return messageId
  }

  const handleStreamEvent = (messageId: string, event: AgentStreamEvent) => {
    if (event.type === 'text_delta') {
      if (event.delta) setHasStreamingContent(true)
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, content: message.content + event.delta }
        : message))
      return
    }
    if (event.type === 'message_reset') {
      setHasStreamingContent(false)
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, content: '' }
        : message))
      return
    }
    setMessages((current) => current.map((message) => message.id === messageId
      ? { ...message, toolCalls: [...(message.toolCalls || []), event.toolCall] }
      : message))
  }

  const runAgent = async (message: string) => {
    if (!message.trim() || running) return
    const document = getDocument()
    const messageId = appendTurn(message.trim())
    setRunning(true)
    try {
      const response = await bridge.runStream(
        { document, message: message.trim(), sessionId: document.id },
        (event) => handleStreamEvent(messageId, event),
      )
      applyAgentResponse(response, document, messageId)
    } catch (error) {
      appendFailure(error, messageId)
    } finally {
      setRunning(false)
      setHasStreamingContent(false)
    }
  }

  const answerAgent = async (answer: string) => {
    if (!answer.trim() || running || !bridge.respond) return
    const document = getDocument()
    const messageId = appendTurn(answer.trim())
    setRunning(true)
    try {
      const response = await bridge.respondStream(
        { answer: answer.trim(), document, sessionId: document.id },
        (event) => handleStreamEvent(messageId, event),
      )
      applyAgentResponse(response, document, messageId)
    } catch (error) {
      appendFailure(error, messageId)
    } finally {
      setRunning(false)
      setHasStreamingContent(false)
    }
  }

  const confirmAgent = async (approved: boolean) => {
    if (running || !bridge.respond) return
    const document = getDocument()
    const userContent = approved ? '确认执行' : '取消操作'
    const messageId = appendTurn(userContent)
    setRunning(true)
    try {
      const response = await bridge.respondStream(
        { approved, document, sessionId: document.id },
        (event) => handleStreamEvent(messageId, event),
      )
      applyAgentResponse(response, document, messageId)
    } catch (error) {
      appendFailure(error, messageId)
    } finally {
      setRunning(false)
      setHasStreamingContent(false)
    }
  }

  const submitChat = () => {
    const message = prompt.trim()
    if (!message || running || pendingInteraction?.type === 'confirmation') return
    setPrompt('')
    if (pendingInteraction?.type === 'ask_user') void answerAgent(message)
    else void runAgent(message)
  }

  return (
    <section className="chat-panel">
      <header className="chat-header">
        <div className="chat-agent">
          <span className="chat-agent-icon"><Bot size={18} /></span>
          <div><strong>文档智能体</strong><span><i className={running ? 'is-busy' : ''} />{running ? '正在处理' : pendingInteraction ? '等待回复' : '在线'}</span></div>
        </div>
        <button className="chat-close-button" type="button" aria-label="关闭智能体" title="关闭智能体" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="chat-thread">
        {messages.map((message) => <ChatMessageView item={message} key={message.id} />)}
        {running && !hasStreamingContent && <div className="typing-indicator"><LoaderCircle size={15} /><span>正在处理</span></div>}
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
  )
}

function ChatMessageView({ item }: { item: ChatMessage }) {
  const toolCalls = item.response?.toolCalls || item.toolCalls || []
  if (!item.content && !toolCalls.length) return null
  return (
    <article className={`chat-message ${item.role}`}>
      {item.content && <div className={`message-bubble${item.streaming ? ' is-streaming' : ''}`}><Markdown remarkPlugins={[remarkGfm]}>{item.content}</Markdown></div>}
      {toolCalls.length > 0 && <div className="tool-call-chips"><Wrench size={12} />{toolCalls.map((call, index) => <span key={`${call.name}-${index}`}>{call.name}</span>)}</div>}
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
