import type { ChatEvent, ChatMessage as ChatMessageModel } from './aiChatApi'
import { newSessionId, type ChatSession, type ChatStore } from './chatStorage'
import { aiBindingKey, type AIBinding } from './AIContext'

/** 空消息/空绑定常量：保证「空态」下引用稳定，避免无谓重渲染。 */
export const EMPTY_MESSAGES: ChatMessageModel[] = []
export const EMPTY_BINDINGS: AIBinding[] = []

/** 输入框内置命令（整条消息恰好等于 `/命令` 才触发）。 */
export const SLASH_COMMANDS = ['new', 'clear'] as const
export type SlashCommand = (typeof SLASH_COMMANDS)[number]

/** 命令说明文案的 i18n key（输入 `/` 时的提示行使用）。 */
export const SLASH_COMMAND_HINT_KEYS = {
  new: 'ai.chat.commandNewHint',
  clear: 'ai.chat.commandClearHint',
} as const satisfies Record<SlashCommand, string>

/** 识别内置命令；只认整条消息精确命中，`/api 路径` 这类正常提问照旧发给模型。 */
export function parseSlashCommand(text: string): SlashCommand | null {
  const match = text.trim().match(/^\/([a-z]+)$/i)
  if (!match) return null
  const name = match[1].toLowerCase()
  return (SLASH_COMMANDS as readonly string[]).includes(name) ? (name as SlashCommand) : null
}

/** 入口问题的归一化：空白折叠成单行，空串按「无问题」处理。 */
export function normalizePrompt(prompt?: string): string | undefined {
  const value = prompt?.replace(/\s+/g, ' ').trim()
  return value ? value : undefined
}

/** `@` 提及菜单最多渲染的行数：空间/项目通常不多，防止极端规模一次性铺满输入区。 */
export const MENTION_RENDER_LIMIT = 50

/** 光标前正在输入的 `@` 提及：`start` 是 @ 的下标，`query` 是 @ 之后、光标之前的关键词。 */
export interface MentionQuery {
  start: number
  query: string
}

/**
 * 解析光标前正在输入的 `@` 提及。
 * 只认行首/空白后的 @，或前一个字符不属于邮箱本地部分字符（如中文紧挨 @ 也能触发）；
 * `foo@bar.com` 这类正常文本不会被误判。关键词里出现空白即认为提及已结束。
 */
export function parseMention(value: string, caret: number): MentionQuery | null {
  const before = value.slice(0, Math.max(0, Math.min(caret, value.length)))
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  if (at > 0 && /[A-Za-z0-9._%+-]/.test(before[at - 1])) return null
  const query = before.slice(at + 1)
  if (/\s/.test(query)) return null
  return { start: at, query }
}

/** 把 `空间/项目` 选项值还原成绑定对象（按首个 / 切分，项目名本身可含 /）。 */
export function toBinding(value: string): AIBinding {
  const at = value.indexOf('/')
  if (at < 0) return { namespace: value }
  return { namespace: value.slice(0, at), project: value.slice(at + 1) }
}

/** 光标是否停在首行且无选区：此时 ↑ 才回溯历史，其余情况交给默认的光标移动。 */
export function isCaretOnFirstLine(el: HTMLTextAreaElement): boolean {
  if (el.selectionStart !== el.selectionEnd) return false
  return !el.value.slice(0, el.selectionStart).includes('\n')
}

/** 两组绑定是否等价（`空间/项目` 集合比较，顺序无关）。 */
export function sameBindings(a: AIBinding[], b: AIBinding[]): boolean {
  if (a.length !== b.length) return false
  const keysA = new Set(a.map(aiBindingKey))
  const keysB = new Set(b.map(aiBindingKey))
  if (keysA.size !== keysB.size) return false
  return [...keysA].every((key) => keysB.has(key))
}

/** 新建一段空会话（未发言，不落盘）。 */
export function makeSession(bindings: AIBinding[]): ChatSession {
  return { id: newSessionId(), title: '', updatedAt: Date.now(), bindings, messages: [] }
}

/** 取当前选中会话；存储损坏时可能找不到，按空态处理。 */
export function getActive(store: ChatStore): ChatSession | null {
  return store.sessions.find((session) => session.id === store.activeId) ?? null
}

/** 读取当前选中会话的消息（流式回调里用，避免闭包过期）。 */
export function messagesRefOf(store: ChatStore): ChatMessageModel[] {
  return getActive(store)?.messages ?? EMPTY_MESSAGES
}

/** 文本增量追加到当前 assistant 消息；上一帧是工具结果时新开一条 assistant。 */
export function appendAssistantText(messages: ChatMessageModel[], text: string): ChatMessageModel[] {
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'assistant') {
    return [...messages, { role: 'assistant', content: text }]
  }
  return [...messages.slice(0, -1), { ...last, content: `${last.content ?? ''}${text}` }]
}

/** 记录模型发起的工具调用：同一轮里合并进末尾的 assistant 消息（按 id 去重）。 */
export function upsertToolCall(
  messages: ChatMessageModel[],
  event: Extract<ChatEvent, { type: 'tool_call' }>,
): ChatMessageModel[] {
  const call = {
    id: event.id,
    type: 'function' as const,
    function: { name: event.name, arguments: event.arguments },
  }
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'assistant') {
    return [...messages, { role: 'assistant', tool_calls: [call] }]
  }
  const calls = last.tool_calls ?? []
  const replaced = calls.some((item) => item.id === call.id)
    ? calls.map((item) => (item.id === call.id ? call : item))
    : [...calls, call]
  return [...messages.slice(0, -1), { ...last, tool_calls: replaced }]
}

/** 追加工具结果；已有同一 tool_call_id 的消息时跳过（防重复推进历史）。 */
export function appendToolResult(
  messages: ChatMessageModel[],
  event: Extract<ChatEvent, { type: 'tool_result' }>,
): ChatMessageModel[] {
  const exists = messages.some(
    (message) => message.role === 'tool' && message.tool_call_id === event.id,
  )
  if (exists) return messages
  return [
    ...messages,
    { role: 'tool', tool_call_id: event.id, content: event.content, ok: event.ok },
  ]
}

/**
 * 合并工具结果状态：need_confirm 帧回传的完整消息状态来自服务端，不含本地 `ok` 字段；
 * 按 tool_call_id 把本地已记录的结果标志补回，避免重开后失败工具被误标成成功。
 */
export function mergeToolOutcome(
  previous: ChatMessageModel[],
  next: ChatMessageModel[],
): ChatMessageModel[] {
  const outcomeById = new Map<string, boolean>()
  for (const message of previous) {
    if (message.role === 'tool' && message.tool_call_id && typeof message.ok === 'boolean') {
      outcomeById.set(message.tool_call_id, message.ok)
    }
  }
  if (outcomeById.size === 0) return next
  let changed = false
  const merged = next.map((message) => {
    if (message.role !== 'tool' || !message.tool_call_id) return message
    if (typeof message.ok === 'boolean') return message
    const ok = outcomeById.get(message.tool_call_id)
    if (ok === undefined) return message
    changed = true
    return { ...message, ok }
  })
  return changed ? merged : next
}
