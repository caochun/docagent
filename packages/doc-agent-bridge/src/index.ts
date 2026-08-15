import {
  applyDocCommands,
  createBlockId,
  type DocCommand,
  type DocumentModel,
  type DocumentPatchResult,
} from '@docagent/doc-tools'

export type AgentToolCall = {
  args: Record<string, unknown>
  name: string
}

export type AgentQuestionOption = {
  description?: string
  label: string
}

export type AgentInteraction =
  | {
      multiSelect: boolean
      options: AgentQuestionOption[]
      question: string
      type: 'ask_user'
    }
  | {
      args: Record<string, unknown>
      reason: string
      toolName: string
      type: 'confirmation'
    }

export type AgentRunStatus = 'completed' | 'confirmation_required' | 'input_required'

export type AgentStreamEvent =
  | { delta: string; type: 'text_delta' }
  | { type: 'message_reset' }
  | { toolCall: AgentToolCall; type: 'tool_call' }

export type AgentStreamObserver = (event: AgentStreamEvent) => void

export type AgentRunRequest = {
  document: DocumentModel
  message: string
  sessionId?: string
}

export type AgentRespondRequest = {
  answer?: string
  approved?: boolean
  document: DocumentModel
  sessionId?: string
}

export type AgentRunResponse = {
  assistantMessage: string
  commands: DocCommand[]
  document: DocumentModel
  interaction?: AgentInteraction
  results: DocumentPatchResult[]
  source: 'local' | 'oag'
  status: AgentRunStatus
  toolCalls: AgentToolCall[]
}

type OagAgentRunPayload = {
  assistantMessage?: string
  commands?: unknown[]
  error?: string
  interaction?: unknown
  protocolVersion?: string
  status?: AgentRunStatus
  toolCalls?: unknown[]
}

export interface DocumentAgentBridge {
  respond?(request: AgentRespondRequest): Promise<AgentRunResponse>
  respondStream?(request: AgentRespondRequest, observer: AgentStreamObserver): Promise<AgentRunResponse>
  run(request: AgentRunRequest): Promise<AgentRunResponse>
  runStream?(request: AgentRunRequest, observer: AgentStreamObserver): Promise<AgentRunResponse>
}

export class LocalPlanningAgentBridge implements DocumentAgentBridge {
  async run(request: AgentRunRequest): Promise<AgentRunResponse> {
    const commands = planCommandsFromPrompt(request.message, request.document)
    const { document, results } = applyDocCommands(request.document, commands)
    return {
      assistantMessage: buildAssistantMessage(commands, results),
      commands,
      document,
      results,
      source: 'local',
      status: 'completed',
      toolCalls: commands.map((command) => ({ name: command.name, args: command.args as Record<string, unknown> })),
    }
  }

  async runStream(request: AgentRunRequest, observer: AgentStreamObserver): Promise<AgentRunResponse> {
    const response = await this.run(request)
    observer({ delta: response.assistantMessage, type: 'text_delta' })
    return response
  }
}

export class OagHttpAgentBridge implements DocumentAgentBridge {
  private respondEndpoint: string
  private respondStreamEndpoint: string
  private runStreamEndpoint: string

  constructor(private endpoint: string, private sessionId = 'default', respondEndpoint?: string) {
    this.respondEndpoint = respondEndpoint || endpoint.replace(/\/run\/?$/, '/respond')
    this.runStreamEndpoint = appendStreamPath(endpoint)
    this.respondStreamEndpoint = appendStreamPath(this.respondEndpoint)
  }

  async run(request: AgentRunRequest): Promise<AgentRunResponse> {
    const payload = await this.post(this.endpoint, {
      document: request.document,
      message: request.message,
      session_id: request.sessionId || this.sessionId,
    })
    return applyOagPayload(request.document, payload)
  }

  async respond(request: AgentRespondRequest): Promise<AgentRunResponse> {
    const payload = await this.post(this.respondEndpoint, {
      answer: request.answer,
      approved: request.approved,
      document: request.document,
      session_id: request.sessionId || this.sessionId,
    })
    return applyOagPayload(request.document, payload)
  }

  async runStream(request: AgentRunRequest, observer: AgentStreamObserver): Promise<AgentRunResponse> {
    const payload = await this.postStream(this.runStreamEndpoint, {
      document: request.document,
      message: request.message,
      session_id: request.sessionId || this.sessionId,
    }, observer)
    return applyOagPayload(request.document, payload)
  }

  async respondStream(request: AgentRespondRequest, observer: AgentStreamObserver): Promise<AgentRunResponse> {
    const payload = await this.postStream(this.respondStreamEndpoint, {
      answer: request.answer,
      approved: request.approved,
      document: request.document,
      session_id: request.sessionId || this.sessionId,
    }, observer)
    return applyOagPayload(request.document, payload)
  }

  private async post(endpoint: string, body: Record<string, unknown>): Promise<OagAgentRunPayload> {
    const response = await fetch(endpoint, {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    })
    const payload = await parseOagResponse(response)
    if (!response.ok) {
      throw new Error(payload.error || `OAG bridge request failed: ${response.status}`)
    }
    return payload
  }

  private async postStream(endpoint: string, body: Record<string, unknown>, observer: AgentStreamObserver): Promise<OagAgentRunPayload> {
    const response = await fetch(endpoint, {
      body: JSON.stringify(body),
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      method: 'POST',
    })
    if (!response.ok) {
      const payload = await parseOagResponse(response)
      throw new Error(payload.error || `OAG stream request failed: ${response.status}`)
    }
    if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
      throw new Error('OAG bridge returned a non-streaming response')
    }
    return parseOagEventStream(response.body, observer)
  }
}

function appendStreamPath(endpoint: string) {
  return `${endpoint.replace(/\/$/, '')}/stream`
}

function applyOagPayload(document: DocumentModel, payload: OagAgentRunPayload): AgentRunResponse {
  if (payload.protocolVersion !== 'oag-ui/v1') {
    throw new Error(`Unsupported OAG UI protocol: ${payload.protocolVersion || 'missing version'}`)
  }
  const commands = (payload.commands || []).filter(isDocCommand)
  const applied = applyDocCommands(document, commands)
  const toolCalls = (payload.toolCalls || []).filter(isAgentToolCall)
  const interaction = isAgentInteraction(payload.interaction) ? payload.interaction : undefined
  const status = isAgentRunStatus(payload.status) ? payload.status : 'completed'
  if (status !== 'completed' && !interaction) {
    throw new Error(`OAG response ${status} is missing its interaction payload`)
  }

  return {
    assistantMessage: payload.assistantMessage
      || (interaction?.type === 'ask_user' ? interaction.question : buildAssistantMessage(commands, applied.results)),
    commands,
    document: applied.document,
    interaction,
    results: applied.results,
    source: 'oag',
    status,
    toolCalls: toolCalls.length
      ? toolCalls
      : commands.map((command) => ({ name: command.name, args: command.args as Record<string, unknown> })),
  }
}

const DOC_COMMAND_NAMES = new Set<DocCommand['name']>([
  'doc_set_title',
  'doc_replace_document',
  'doc_insert_block',
  'doc_update_block',
  'doc_delete_block',
  'doc_move_block',
  'doc_apply_style',
  'doc_insert_table',
  'doc_add_comment',
  'doc_search_document',
  'doc_get_document_state',
])

function isDocCommand(value: unknown): value is DocCommand {
  if (!value || typeof value !== 'object') return false
  const candidate = value as { args?: unknown; name?: unknown }
  return typeof candidate.name === 'string'
    && DOC_COMMAND_NAMES.has(candidate.name as DocCommand['name'])
    && !!candidate.args
    && typeof candidate.args === 'object'
    && !Array.isArray(candidate.args)
}

function isAgentToolCall(value: unknown): value is AgentToolCall {
  if (!value || typeof value !== 'object') return false
  const candidate = value as { args?: unknown; name?: unknown }
  return typeof candidate.name === 'string'
    && !!candidate.name
    && !!candidate.args
    && typeof candidate.args === 'object'
    && !Array.isArray(candidate.args)
}

function isAgentInteraction(value: unknown): value is AgentInteraction {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  if (candidate.type === 'ask_user') {
    return typeof candidate.question === 'string'
      && Array.isArray(candidate.options)
      && candidate.options.every((option) => {
        if (!option || typeof option !== 'object') return false
        const item = option as Record<string, unknown>
        return typeof item.label === 'string'
          && (item.description === undefined || typeof item.description === 'string')
      })
      && typeof candidate.multiSelect === 'boolean'
  }
  return candidate.type === 'confirmation'
    && typeof candidate.toolName === 'string'
    && typeof candidate.reason === 'string'
    && !!candidate.args
    && typeof candidate.args === 'object'
}

function isAgentRunStatus(value: unknown): value is AgentRunStatus {
  return value === 'completed' || value === 'input_required' || value === 'confirmation_required'
}

async function parseOagResponse(response: Response): Promise<OagAgentRunPayload> {
  try {
    return await response.json() as OagAgentRunPayload
  } catch {
    throw new Error(`OAG bridge returned an invalid response (${response.status})`)
  }
}

async function parseOagEventStream(stream: ReadableStream<Uint8Array>, observer: AgentStreamObserver): Promise<OagAgentRunPayload> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = ''
  let dataLines: string[] = []
  let ready = false
  let result: OagAgentRunPayload | undefined

  const dispatch = () => {
    if (!eventName && !dataLines.length) return
    const data = parseSseData(dataLines.join('\n'))
    if (eventName === 'ready') {
      if (data.protocolVersion !== 'oag-ui-sse/v1') {
        throw new Error(`Unsupported OAG stream protocol: ${String(data.protocolVersion || 'missing version')}`)
      }
      ready = true
    } else if (eventName === 'text_delta' && typeof data.delta === 'string') {
      observer({ delta: data.delta, type: 'text_delta' })
    } else if (eventName === 'message_reset') {
      observer({ type: 'message_reset' })
    } else if (eventName === 'tool_call' && isAgentToolCall(data)) {
      observer({ toolCall: data, type: 'tool_call' })
    } else if (eventName === 'result') {
      result = data as OagAgentRunPayload
    } else if (eventName === 'error') {
      throw new Error(typeof data.error === 'string' ? data.error : 'OAG stream failed')
    }
    eventName = ''
    dataLines = []
  }

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line) {
      dispatch()
    } else if (line.startsWith('event:')) {
      eventName = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    let lineEnd = buffer.indexOf('\n')
    while (lineEnd >= 0) {
      processLine(buffer.slice(0, lineEnd))
      buffer = buffer.slice(lineEnd + 1)
      lineEnd = buffer.indexOf('\n')
    }
    if (done) break
  }
  if (buffer) processLine(buffer)
  dispatch()
  if (!ready) throw new Error('OAG stream did not declare its protocol version')
  if (!result) throw new Error('OAG stream ended without a final result')
  return result
}

function parseSseData(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // Report a protocol error below.
  }
  throw new Error('OAG stream returned invalid event data')
}

export function planCommandsFromPrompt(prompt: string, document: DocumentModel): DocCommand[] {
  const normalized = prompt.trim()
  if (!normalized) return [{ name: 'doc_get_document_state', args: {} }]

  const wantsDraft = /生成|起草|写一份|创建|制作/i.test(normalized)
  const wantsTable = /表格|计划表|清单|排期/i.test(normalized)

  if (wantsDraft && wantsTable) {
    const draft = createDraftDocumentCommands(normalized)
    const replace = draft[0]
    const afterBlockId = replace.name === 'doc_replace_document' ? replace.args.blocks.at(-1)?.id : undefined
    return [
      ...draft,
      { name: 'doc_insert_table', args: { afterBlockId, columns: 4, rows: 4, title: extractTitle(normalized, '执行清单') } },
    ]
  }

  if (/搜索|查找|find/i.test(normalized)) {
    const query = normalized.replace(/搜索|查找|find/gi, '').trim() || normalized
    return [{ name: 'doc_search_document', args: { query } }]
  }

  if (/批注|评论|comment/i.test(normalized)) {
    const target = document.blocks[1] || document.blocks[0]
    return target ? [{ name: 'doc_add_comment', args: { blockId: target.id, text: normalized } }] : []
  }

  if (wantsTable) {
    return [{ name: 'doc_insert_table', args: { columns: 4, rows: 4, title: extractTitle(normalized, '执行清单') } }]
  }

  if (/润色|正式|改写|优化/i.test(normalized)) {
    const paragraph = document.blocks.find((block) => block.type === 'paragraph')
    if (!paragraph) return [{ name: 'doc_get_document_state', args: {} }]
    return [{
      name: 'doc_update_block',
      args: {
        blockId: paragraph.id,
        patch: { text: `${paragraph.text.replace(/。?$/, '。')}表达已调整为更正式、清晰、适合协作文档的语气。` },
      },
    }]
  }

  return createDraftDocumentCommands(normalized)
}

export function createDraftDocumentCommands(prompt: string): DocCommand[] {
  const title = extractTitle(prompt, '智能文档初稿')
  return [{
    name: 'doc_replace_document',
    args: {
      title,
      blocks: [
        { id: createBlockId('heading'), type: 'heading', level: 1, text: title, style: { align: 'center', fontSize: 32, bold: true } },
        { id: createBlockId('paragraph'), type: 'paragraph', text: `本文档根据用户需求“${prompt}”生成，后续可继续由智能体扩写、改写或排版。` },
        { id: createBlockId('heading'), type: 'heading', level: 2, text: '目标' },
        { id: createBlockId('paragraph'), type: 'paragraph', text: '明确文档要解决的问题、目标读者和最终交付标准。' },
        { id: createBlockId('heading'), type: 'heading', level: 2, text: '核心内容' },
        { id: createBlockId('list'), type: 'list', kind: 'bullet', items: ['梳理背景与关键事实', '形成可执行的结构化方案', '补充风险、时间计划和责任分工'] },
        { id: createBlockId('heading'), type: 'heading', level: 2, text: '下一步' },
        { id: createBlockId('paragraph'), type: 'paragraph', text: '请审阅大纲，并指出需要补充、删除或改写的部分。' },
      ],
    },
  }]
}

function extractTitle(prompt: string, fallback: string) {
  const cleaned = prompt
    .replace(/^(帮我|请|生成|写一份|创建|起草|制作)/, '')
    .replace(/[。.!！?？].*$/, '')
    .trim()
  return (cleaned || fallback).slice(0, 36)
}

function buildAssistantMessage(commands: DocCommand[], results: DocumentPatchResult[]) {
  if (!commands.length) return '没有生成可执行的文档操作。'
  const changed = results.filter((result) => result.changed).length
  const readOnly = results.length - changed
  return `已调用 ${commands.length} 个文档工具，完成 ${changed} 个写操作${readOnly ? `、${readOnly} 个只读操作` : ''}。`
}
