export type DocStyle = {
  align?: 'left' | 'center' | 'right' | 'justify'
  backgroundColor?: string
  bold?: boolean
  color?: string
  fontFamily?: string
  fontSize?: number
  italic?: boolean
  lineHeight?: number
  underline?: boolean
}

export type DocBlockBase = {
  id: string
  style?: DocStyle
}

export type HeadingBlock = DocBlockBase & {
  type: 'heading'
  level: 1 | 2 | 3
  text: string
}

export type ParagraphBlock = DocBlockBase & {
  type: 'paragraph'
  text: string
}

export type ListBlock = DocBlockBase & {
  type: 'list'
  kind: 'bullet' | 'ordered' | 'task'
  items: string[]
}

export type QuoteBlock = DocBlockBase & {
  type: 'quote'
  text: string
}

export type TableBlock = DocBlockBase & {
  type: 'table'
  header: string[]
  rows: string[][]
}

export type DocBlock = HeadingBlock | ParagraphBlock | ListBlock | QuoteBlock | TableBlock

export type DocComment = {
  blockId: string
  id: string
  resolved?: boolean
  text: string
}

export type DocumentModel = {
  blocks: DocBlock[]
  comments: DocComment[]
  id: string
  title: string
  updatedAt: string
}

export type DocumentPatchResult = {
  changed: boolean
  document: DocumentModel
  message: string
  presentation?: Record<string, unknown>
}

export type JsonSchema = {
  additionalProperties?: boolean
  description?: string
  enum?: string[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
  type: 'array' | 'boolean' | 'integer' | 'number' | 'object' | 'string'
}

export type DocToolDefinition = {
  description: string
  mutatesDocument: boolean
  name: string
  parameters: JsonSchema
  requiresConfirmation: boolean
}

export type SetTitleCommand = {
  name: 'doc_set_title'
  args: { title: string }
}

export type ReplaceDocumentCommand = {
  name: 'doc_replace_document'
  args: { blocks: DocBlock[]; title?: string }
}

export type InsertBlockCommand = {
  name: 'doc_insert_block'
  args: { afterBlockId?: string; block: DocBlock }
}

export type UpdateBlockCommand = {
  name: 'doc_update_block'
  args: { blockId: string; patch: Partial<DocBlock> }
}

export type DeleteBlockCommand = {
  name: 'doc_delete_block'
  args: { blockId: string }
}

export type MoveBlockCommand = {
  name: 'doc_move_block'
  args: { blockId: string; afterBlockId?: string }
}

export type ApplyStyleCommand = {
  name: 'doc_apply_style'
  args: { blockId: string; style: DocStyle }
}

export type InsertTableCommand = {
  name: 'doc_insert_table'
  args: { afterBlockId?: string; columns: number; rows: number; title?: string }
}

export type AddCommentCommand = {
  name: 'doc_add_comment'
  args: { blockId: string; text: string }
}

export type SearchDocumentCommand = {
  name: 'doc_search_document'
  args: { query: string }
}

export type GetDocumentStateCommand = {
  name: 'doc_get_document_state'
  args: Record<string, never>
}

export type DocCommand =
  | SetTitleCommand
  | ReplaceDocumentCommand
  | InsertBlockCommand
  | UpdateBlockCommand
  | DeleteBlockCommand
  | MoveBlockCommand
  | ApplyStyleCommand
  | InsertTableCommand
  | AddCommentCommand
  | SearchDocumentCommand
  | GetDocumentStateCommand

const now = () => new Date().toISOString()

export function createBlockId(prefix = 'block') {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`
}

export function createInitialDocument(): DocumentModel {
  return {
    blocks: [
      { id: createBlockId('heading'), type: 'heading', level: 1, text: '空白文档' },
      { id: createBlockId('paragraph'), type: 'paragraph', text: '在右侧输入需求，让智能体用文档工具生成和修改内容。' },
    ],
    comments: [],
    id: `doc-${Date.now().toString(36)}`,
    title: '智能文档',
    updatedAt: now(),
  }
}

export function cloneDocument(document: DocumentModel): DocumentModel {
  return JSON.parse(JSON.stringify(document)) as DocumentModel
}

export function applyDocCommand(document: DocumentModel, command: DocCommand): DocumentPatchResult {
  const next = cloneDocument(document)
  const markChanged = (message: string, presentation?: Record<string, unknown>): DocumentPatchResult => ({
    changed: true,
    document: { ...next, updatedAt: now() },
    message,
    presentation,
  })

  switch (command.name) {
    case 'doc_get_document_state':
      return {
        changed: false,
        document,
        message: `文档包含 ${document.blocks.length} 个块、${document.comments.length} 条批注`,
        presentation: { document },
      }
    case 'doc_set_title':
      next.title = command.args.title.trim() || '未命名文档'
      return markChanged(`标题已更新为「${next.title}」`)
    case 'doc_replace_document':
      next.blocks = normalizeBlocks(command.args.blocks)
      if (command.args.title) next.title = command.args.title
      return markChanged('文档内容已整体替换', { focusBlockId: next.blocks[0]?.id })
    case 'doc_insert_block': {
      const block = normalizeBlock(command.args.block)
      const index = insertionIndex(next.blocks, command.args.afterBlockId)
      next.blocks.splice(index, 0, block)
      return markChanged(`已插入 ${describeBlock(block)}`, { focusBlockId: block.id })
    }
    case 'doc_update_block': {
      const index = next.blocks.findIndex((block) => block.id === command.args.blockId)
      if (index < 0) return unchanged(document, `未找到块 ${command.args.blockId}`)
      next.blocks[index] = { ...next.blocks[index], ...command.args.patch } as DocBlock
      return markChanged(`已更新 ${describeBlock(next.blocks[index])}`, { focusBlockId: command.args.blockId })
    }
    case 'doc_delete_block': {
      const index = next.blocks.findIndex((block) => block.id === command.args.blockId)
      if (index < 0) return unchanged(document, `未找到块 ${command.args.blockId}`)
      const [removed] = next.blocks.splice(index, 1)
      next.comments = next.comments.filter((comment) => comment.blockId !== command.args.blockId)
      return markChanged(`已删除 ${describeBlock(removed)}`)
    }
    case 'doc_move_block': {
      const index = next.blocks.findIndex((block) => block.id === command.args.blockId)
      if (index < 0) return unchanged(document, `未找到块 ${command.args.blockId}`)
      const [block] = next.blocks.splice(index, 1)
      const targetIndex = insertionIndex(next.blocks, command.args.afterBlockId)
      next.blocks.splice(targetIndex, 0, block)
      return markChanged(`已移动 ${describeBlock(block)}`, { focusBlockId: block.id })
    }
    case 'doc_apply_style': {
      const block = next.blocks.find((item) => item.id === command.args.blockId)
      if (!block) return unchanged(document, `未找到块 ${command.args.blockId}`)
      block.style = { ...block.style, ...command.args.style }
      return markChanged(`已更新 ${describeBlock(block)} 的样式`, { focusBlockId: block.id })
    }
    case 'doc_insert_table': {
      const columns = clampInteger(command.args.columns, 1, 8)
      const rows = clampInteger(command.args.rows, 1, 20)
      const block: TableBlock = {
        id: createBlockId('table'),
        type: 'table',
        header: Array.from({ length: columns }, (_, index) => `列 ${index + 1}`),
        rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => '')),
      }
      const index = insertionIndex(next.blocks, command.args.afterBlockId)
      if (command.args.title) next.blocks.splice(index, 0, { id: createBlockId('heading'), type: 'heading', level: 2, text: command.args.title })
      next.blocks.splice(command.args.title ? index + 1 : index, 0, block)
      return markChanged(`已插入 ${rows} 行 ${columns} 列表格`, { focusBlockId: block.id })
    }
    case 'doc_add_comment': {
      if (!next.blocks.some((block) => block.id === command.args.blockId)) return unchanged(document, `未找到块 ${command.args.blockId}`)
      const comment: DocComment = { blockId: command.args.blockId, id: createBlockId('comment'), text: command.args.text }
      next.comments.push(comment)
      return markChanged('已添加批注', { comment })
    }
    case 'doc_search_document': {
      const matches = searchDocument(document, command.args.query)
      return {
        changed: false,
        document,
        message: `找到 ${matches.length} 个匹配项`,
        presentation: { matches },
      }
    }
    default:
      return unchanged(document, '未知文档工具')
  }
}

export function applyDocCommands(document: DocumentModel, commands: DocCommand[]) {
  const results: DocumentPatchResult[] = []
  let current = document
  for (const command of commands) {
    const result = applyDocCommand(current, command)
    results.push(result)
    current = result.document
  }
  return { document: current, results }
}

export function getDocumentOutline(document: DocumentModel) {
  return document.blocks
    .filter((block): block is HeadingBlock => block.type === 'heading')
    .map((block) => ({ blockId: block.id, level: block.level, text: block.text }))
}

export function getDocumentText(document: DocumentModel) {
  return document.blocks.map(blockText).join('\n')
}

export function searchDocument(document: DocumentModel, query: string) {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return []
  return document.blocks.flatMap((block) => {
    const text = blockText(block)
    const index = text.toLocaleLowerCase().indexOf(normalized)
    return index >= 0 ? [{ blockId: block.id, index, preview: text.slice(Math.max(0, index - 20), index + normalized.length + 20) }] : []
  })
}

export function documentToMarkdown(document: DocumentModel) {
  const blocks = document.blocks.map((block) => {
    if (block.type === 'heading') return `${'#'.repeat(block.level)} ${block.text}`
    if (block.type === 'paragraph') return block.text
    if (block.type === 'quote') return `> ${block.text}`
    if (block.type === 'list') return block.items.map((item, index) => {
      if (block.kind === 'ordered') return `${index + 1}. ${item}`
      if (block.kind === 'task') return `- [ ] ${item}`
      return `- ${item}`
    }).join('\n')
    return [
      `| ${block.header.join(' | ')} |`,
      `| ${block.header.map(() => '---').join(' | ')} |`,
      ...block.rows.map((row) => `| ${row.join(' | ')} |`),
    ].join('\n')
  })
  return [`# ${document.title}`, ...blocks].join('\n\n')
}

export const DOC_TOOL_DEFINITIONS: DocToolDefinition[] = [
  {
    name: 'doc_get_document_state',
    description: '读取当前文档结构、标题、块列表和批注，不修改文档。',
    mutatesDocument: false,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    name: 'doc_set_title',
    description: '设置文档标题。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ title: { type: 'string', description: '新的文档标题' } }, ['title']),
  },
  {
    name: 'doc_replace_document',
    description: '用结构化块整体替换文档内容。适合生成全新初稿，执行前应向用户说明会覆盖正文。',
    mutatesDocument: true,
    requiresConfirmation: true,
    parameters: objectSchema({ title: { type: 'string' }, blocks: { type: 'array', items: { type: 'object', additionalProperties: true } } }, ['blocks']),
  },
  {
    name: 'doc_insert_block',
    description: '在指定块后插入标题、段落、列表、引用或表格块。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ afterBlockId: { type: 'string' }, block: { type: 'object', additionalProperties: true } }, ['block']),
  },
  {
    name: 'doc_update_block',
    description: '更新指定块的文本、列表项、表格内容或标题级别。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ blockId: { type: 'string' }, patch: { type: 'object', additionalProperties: true } }, ['blockId', 'patch']),
  },
  {
    name: 'doc_delete_block',
    description: '删除指定块及其批注。删除大量内容前应让用户确认。',
    mutatesDocument: true,
    requiresConfirmation: true,
    parameters: objectSchema({ blockId: { type: 'string' } }, ['blockId']),
  },
  {
    name: 'doc_move_block',
    description: '移动章节或内容块到另一个块之后。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ blockId: { type: 'string' }, afterBlockId: { type: 'string' } }, ['blockId']),
  },
  {
    name: 'doc_apply_style',
    description: '给块应用字体、颜色、对齐、字号和行距等样式。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ blockId: { type: 'string' }, style: { type: 'object', additionalProperties: true } }, ['blockId', 'style']),
  },
  {
    name: 'doc_insert_table',
    description: '插入结构化表格。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ afterBlockId: { type: 'string' }, columns: { type: 'integer' }, rows: { type: 'integer' }, title: { type: 'string' } }, ['columns', 'rows']),
  },
  {
    name: 'doc_add_comment',
    description: '给指定块添加批注。',
    mutatesDocument: true,
    requiresConfirmation: false,
    parameters: objectSchema({ blockId: { type: 'string' }, text: { type: 'string' } }, ['blockId', 'text']),
  },
  {
    name: 'doc_search_document',
    description: '搜索文档文本并返回匹配块。',
    mutatesDocument: false,
    requiresConfirmation: false,
    parameters: objectSchema({ query: { type: 'string' } }, ['query']),
  },
]

function objectSchema(properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema {
  return { type: 'object', properties, required, additionalProperties: false }
}

function normalizeBlocks(blocks: DocBlock[]) {
  return blocks.map(normalizeBlock)
}

function normalizeBlock(block: DocBlock): DocBlock {
  const id = block.id || createBlockId(block.type)
  if (block.type === 'heading') return { ...block, id, level: block.level || 1, text: block.text || '' }
  if (block.type === 'paragraph') return { ...block, id, text: block.text || '' }
  if (block.type === 'quote') return { ...block, id, text: block.text || '' }
  if (block.type === 'list') return { ...block, id, kind: block.kind || 'bullet', items: block.items || [] }
  return { ...block, id, header: block.header || [], rows: block.rows || [] }
}

function insertionIndex(blocks: DocBlock[], afterBlockId?: string) {
  if (!afterBlockId) return blocks.length
  const index = blocks.findIndex((block) => block.id === afterBlockId)
  return index < 0 ? blocks.length : index + 1
}

function unchanged(document: DocumentModel, message: string): DocumentPatchResult {
  return { changed: false, document, message }
}

function describeBlock(block: DocBlock) {
  if (block.type === 'heading') return `标题「${block.text || '未命名'}」`
  if (block.type === 'paragraph') return '段落'
  if (block.type === 'quote') return '引用块'
  if (block.type === 'list') return `${block.kind === 'ordered' ? '编号' : block.kind === 'task' ? '待办' : '项目符号'}列表`
  return '表格'
}

function blockText(block: DocBlock) {
  if (block.type === 'heading' || block.type === 'paragraph' || block.type === 'quote') return block.text
  if (block.type === 'list') return block.items.join('\n')
  return [block.header.join(' '), ...block.rows.map((row) => row.join(' '))].join('\n')
}

function clampInteger(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, Math.round(value)))
}
