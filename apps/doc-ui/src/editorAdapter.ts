import type { JSONContent } from '@tiptap/core'
import type { QQDocSnapshot } from 'qq-doc-clone'
import {
  createBlockId,
  type DocBlock,
  type DocCommand,
  type DocStyle,
  type DocumentModel,
  type DocumentPatchResult,
} from '@docagent/doc-tools'

const now = () => new Date().toISOString()

export function snapshotToDocument(snapshot: QQDocSnapshot, previous?: DocumentModel): DocumentModel {
  const blocks = (snapshot.content.content || []).flatMap((node) => {
    const block = nodeToBlock(node)
    return block ? [block] : []
  })
  const blockIds = new Set(blocks.map((block) => block.id))
  return {
    blocks,
    comments: (previous?.comments || []).filter((comment) => blockIds.has(comment.blockId)),
    id: previous?.id || `doc-${Date.now().toString(36)}`,
    title: snapshot.title.trim() || '未命名文档',
    updatedAt: now(),
  }
}

export function applyAgentResultsToSnapshot(
  snapshot: QQDocSnapshot,
  beforeDocument: DocumentModel,
  commands: DocCommand[],
  results: DocumentPatchResult[],
): QQDocSnapshot {
  let content = snapshot.content.content || []
  let title = snapshot.title
  let previous = beforeDocument

  commands.forEach((command, index) => {
    const result = results[index]
    if (!result) return
    const next = result.document
    if (result.changed) {
      content = command.name === 'doc_replace_document'
        ? next.blocks.map(blockToNode)
        : reconcileTopLevelNodes(content, previous, next)
      if (previous.title !== next.title) title = next.title
    }
    previous = next
  })

  return {
    content: { ...snapshot.content, type: 'doc', content },
    html: snapshot.html,
    title,
  }
}

function reconcileTopLevelNodes(nodes: JSONContent[], previous: DocumentModel, next: DocumentModel) {
  const previousById = new Map(previous.blocks.map((block) => [block.id, block]))
  const nextIds = new Set(next.blocks.map((block) => block.id))
  const editorNodesById = new Map<string, JSONContent>()
  const preservedByAnchor = new Map<string, JSONContent[]>()
  let anchor = '__start__'

  nodes.forEach((node) => {
    const blockId = getBlockId(node)
    if (blockId && previousById.has(blockId)) {
      editorNodesById.set(blockId, node)
      if (nextIds.has(blockId)) anchor = blockId
      return
    }
    const preserved = preservedByAnchor.get(anchor) || []
    preserved.push(node)
    preservedByAnchor.set(anchor, preserved)
  })

  const reconciled = [...(preservedByAnchor.get('__start__') || [])]
  next.blocks.forEach((block) => {
    const existingNode = editorNodesById.get(block.id)
    const previousBlock = previousById.get(block.id)
    reconciled.push(existingNode && previousBlock && blocksEqual(previousBlock, block) ? existingNode : blockToNode(block))
    reconciled.push(...(preservedByAnchor.get(block.id) || []))
  })
  return reconciled
}

function nodeToBlock(node: JSONContent): DocBlock | null {
  const id = getBlockId(node) || createBlockId(node.type || 'block')
  const style = styleFromNode(node)
  if (node.type === 'heading') {
    const level = node.attrs?.level === 2 || node.attrs?.level === 3 ? node.attrs.level : 1
    return withStyle({ id, type: 'heading', level, text: nodeText(node) }, style)
  }
  if (node.type === 'paragraph') return withStyle({ id, type: 'paragraph', text: nodeText(node) }, style)
  if (node.type === 'blockquote' || node.type === 'codeBlock') {
    return withStyle({ id, type: 'quote', text: nodeText(node) }, style)
  }
  if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
    const kind = node.type === 'orderedList' ? 'ordered' : node.type === 'taskList' ? 'task' : 'bullet'
    return withStyle({ id, type: 'list', kind, items: (node.content || []).map(nodeText) }, style)
  }
  if (node.type === 'table') {
    const rows = (node.content || []).map((row) => (row.content || []).map(nodeText))
    return withStyle({ id, type: 'table', header: rows[0] || [], rows: rows.slice(1) }, style)
  }
  if (node.type === 'image') {
    const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '图片'
    return { id, type: 'paragraph', text: `[图片：${alt}]` }
  }
  return null
}

function blockToNode(block: DocBlock): JSONContent {
  const attrs = blockAttrs(block)
  if (block.type === 'heading') {
    return { type: 'heading', attrs: { ...attrs, level: block.level }, content: textContent(block.text, block.style) }
  }
  if (block.type === 'paragraph') {
    return { type: 'paragraph', attrs, content: textContent(block.text, block.style) }
  }
  if (block.type === 'quote') {
    return {
      type: 'blockquote',
      attrs,
      content: [{ type: 'paragraph', content: textContent(block.text, block.style) }],
    }
  }
  if (block.type === 'list') {
    const task = block.kind === 'task'
    return {
      type: task ? 'taskList' : block.kind === 'ordered' ? 'orderedList' : 'bulletList',
      attrs,
      content: block.items.map((item) => ({
        type: task ? 'taskItem' : 'listItem',
        attrs: task ? { checked: false } : undefined,
        content: [{ type: 'paragraph', content: textContent(item, block.style) }],
      })),
    }
  }
  const tableRows = [block.header, ...block.rows]
  return {
    type: 'table',
    attrs,
    content: tableRows.map((row, rowIndex) => ({
      type: 'tableRow',
      content: row.map((cell) => ({
        type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
        attrs: { colspan: 1, rowspan: 1, colwidth: null },
        content: [{ type: 'paragraph', content: textContent(cell, block.style) }],
      })),
    })),
  }
}

function getBlockId(node: JSONContent) {
  return typeof node.attrs?.blockId === 'string' && node.attrs.blockId ? node.attrs.blockId : undefined
}

function nodeText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text
  return (node.content || []).map(nodeText).join(node.type === 'tableRow' ? '\t' : node.type === 'hardBreak' ? '\n' : '')
}

function styleFromNode(node: JSONContent): DocStyle | undefined {
  const firstText = findFirstText(node)
  const marks = firstText?.marks || []
  const textStyle = marks.find((mark) => mark.type === 'textStyle')?.attrs || {}
  const style: DocStyle = {
    align: isAlignment(node.attrs?.textAlign) ? node.attrs?.textAlign : undefined,
    backgroundColor: stringValue(textStyle.backgroundColor),
    bold: marks.some((mark) => mark.type === 'bold') || undefined,
    color: stringValue(textStyle.color),
    fontFamily: stringValue(textStyle.fontFamily),
    fontSize: numberValue(textStyle.fontSize),
    italic: marks.some((mark) => mark.type === 'italic') || undefined,
    lineHeight: numberValue(textStyle.lineHeight),
    underline: marks.some((mark) => mark.type === 'underline') || undefined,
  }
  return Object.values(style).some((value) => value !== undefined) ? style : undefined
}

function findFirstText(node: JSONContent): JSONContent | undefined {
  if (typeof node.text === 'string') return node
  for (const child of node.content || []) {
    const match = findFirstText(child)
    if (match) return match
  }
  return undefined
}

function blockAttrs(block: DocBlock) {
  return {
    blockId: block.id,
    textAlign: block.style?.align || null,
  }
}

function textContent(text: string, style?: DocStyle): JSONContent[] | undefined {
  if (!text) return undefined
  const marks: NonNullable<JSONContent['marks']> = []
  const textStyle: Record<string, string> = {}
  if (style?.color) textStyle.color = style.color
  if (style?.backgroundColor) textStyle.backgroundColor = style.backgroundColor
  if (style?.fontFamily) textStyle.fontFamily = style.fontFamily
  if (style?.fontSize) textStyle.fontSize = `${style.fontSize}px`
  if (style?.lineHeight) textStyle.lineHeight = String(style.lineHeight)
  if (Object.keys(textStyle).length) marks.push({ type: 'textStyle', attrs: textStyle })
  if (style?.bold) marks.push({ type: 'bold' })
  if (style?.italic) marks.push({ type: 'italic' })
  if (style?.underline) marks.push({ type: 'underline' })
  return [{ type: 'text', text, marks: marks.length ? marks : undefined }]
}

function withStyle<T extends DocBlock>(block: T, style?: DocStyle): T {
  return style ? { ...block, style } : block
}

function blocksEqual(left: DocBlock, right: DocBlock) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value ? value : undefined
}

function numberValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function isAlignment(value: unknown): value is NonNullable<DocStyle['align']> {
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify'
}
