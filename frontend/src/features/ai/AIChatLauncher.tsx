import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth/AuthProvider'
import { useDraggableDialog } from '@/hooks/useDraggableDialog'
import { useOverlayZ } from '@/hooks/useOverlayZ'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog'
import { Button } from '@/components/ui/shadcn/button'
import { AISparklesIcon, Icon } from '@/components/Icons'
import { DialogDragFrame } from '@/components/DialogDragFrame'
import { toast } from '@/lib/toast'
import { reportAIUsage } from './aiApi'
import {
  streamChat,
  streamConfirm,
  type ChatEvent,
  type ChatMessage as ChatMessageModel,
  type ChatPendingConfirm,
} from './aiChatApi'
import {
  deriveSessionTitle,
  loadChatStore,
  saveChatStore,
  type ChatSession,
  type ChatStore,
} from './chatStorage'
import { loadAutoApprove, saveAutoApprove } from './aiPrefs'
import type { ToolOutcome } from './ChatMessage'
import { aiBindingKey, type AIBinding } from './AIContext'
import { useAIBindingOptions } from './useAIBindingOptions'
import {
  EMPTY_BINDINGS,
  EMPTY_MESSAGES,
  MENTION_RENDER_LIMIT,
  SLASH_COMMANDS,
  appendAssistantText,
  appendToolResult,
  getActive,
  makeSession,
  mergeToolOutcome,
  messagesRefOf,
  normalizePrompt,
  parseMention,
  parseSlashCommand,
  sameBindings,
  toBinding,
  upsertToolCall,
  type MentionQuery,
  type SlashCommand,
} from './aiChatHelpers'
import { AIChatHistoryPanel } from './AIChatHistoryPanel'
import { AIChatDeleteConfirmDialog } from './AIChatDeleteConfirmDialog'
import { AIChatMessageList } from './AIChatMessageList'
import { AIChatConfirmCard } from './AIChatConfirmCard'
import { AIChatComposer } from './AIChatComposer'

/**
 * 服务端 AI 对话面板：直接调 `/api/ai/chat` 流式接口；对话历史只保存在浏览器
 * localStorage（按用户 email 分键，服务端零会话状态；每个用户保留多段会话，
 * 超过 7 天未更新自动清理，详见 chatStorage）。
 *
 * 交互：
 * - 空白对话展示常见问题，点击即发送；
 * - 只读工具自动执行，写工具暂停并展示确认条（批准/拒绝后继续同一轮对话）；
 * - 生成中可「停止」中断 SSE，已生成的内容保留；
 * - 输入框 ↑/↓ 像命令行一样回溯当前会话已发送的问题（未发送的草稿会暂存并恢复）；
 * - 输入框支持内置命令（整条消息精确命中才触发）：`/new` 新建对话、`/clear` 清除当前对话；
 * - 绑定唯一来源是输入区 chips：输入 `@` 或点「@ 绑定」只是添加入口，选中后 chip 出现在
 *   输入框内，不往正文写 `@文本`（避免绑定被「正文 + bindings」双信号下发给模型）；
 * - 场景入口（项目诊断/日志分析）带来的问题在打开时自动发送；
 * - 「历史对话」可切换此前的会话，每段会话恢复当时的绑定范围；
 * - 换绑不会污染旧会话：已有内容时另开一段新会话，旧会话保留在历史里。
 */
export function AIChatLauncher({
  open,
  onClose,
  initialPrompt,
  initialBinding,
  assistantTitle,
  entryNonce = 0,
}: {
  open: boolean
  onClose: () => void
  /** 场景入口带来的首条问题：打开时自动发送。 */
  initialPrompt?: string
  /** 项目卡片入口带来的默认绑定：作为对话上下文随请求下发。 */
  initialBinding?: AIBinding
  /** 面板标题（如「duc 的 AI 助手」）。 */
  assistantTitle?: string
  /** 入口点击序号：面板已打开时再次点击入口会递增，用于只处理一次新上下文。 */
  entryNonce?: number
}) {
  const { t, i18n } = useTranslation()
  /** 当前界面语言：随每次请求下发，服务端要求模型用同一语言回答。 */
  const localeRef = useRef(i18n.language)
  localeRef.current = i18n.language
  const { user } = useAuth()
  const email = user?.email ?? ''
  const dnd = useDraggableDialog()

  /** 会话列表 + 当前选中会话；唯一的状态源，messages/bindings 均由其派生。 */
  const [store, setStore] = useState<ChatStore>(() => {
    const session = makeSession(initialBinding ? [initialBinding] : [])
    return { activeId: session.id, sessions: [session] }
  })
  /** 流式回调与事件处理器读 ref，避免闭包拿到旧会话列表。 */
  const storeRef = useRef(store)
  const emailRef = useRef(email)
  emailRef.current = email
  /** 历史面板是否展开。 */
  const [historyOpen, setHistoryOpen] = useState(false)
  /** 待删除的会话 id（非空时弹出删除确认框）。 */
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  /** 确认框 z：打开时重新取 nextZIndex()，保证盖过同样在累加 z 的可拖拽宿主弹窗。 */
  const deleteDialogZ = useOverlayZ(deleteTarget !== null)
  /** 已按哪个用户加载过本地历史（换账号时重新读取，不继承上一个人的内存会话）。 */
  const historyEmailRef = useRef<string | null>(null)

  /** 正在流式生成（含等待上游首字节）。 */
  const [streaming, setStreaming] = useState(false)
  const streamingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  /** 等待确认的写工具；非空时禁止发送新消息、切换会话与换绑。 */
  const [pending, setPending] = useState<ChatPendingConfirm | null>(null)
  const pendingRef = useRef<ChatPendingConfirm | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 免确认模式：写工具到达时前端自动批准，不再逐次弹确认条（票据校验仍在服务端）。 */
  const [autoApprove, setAutoApprove] = useState(false)
  const autoApproveRef = useRef(false)
  autoApproveRef.current = autoApprove
  /** 已按哪个用户恢复过免确认开关（换账号时重新读取）。 */
  const autoApproveLoadedForRef = useRef<string | null>(null)
  useEffect(() => {
    if (!email || autoApproveLoadedForRef.current === email) return
    autoApproveLoadedForRef.current = email
    const stored = loadAutoApprove(email)
    autoApproveRef.current = stored
    setAutoApprove(stored)
  }, [email])
  /** 本轮 SSE 结束时是否需要自动批准刚收到的 need_confirm。 */
  const autoConfirmRef = useRef(false)
  /** 自动批准走与按钮相同的提交路径；用 ref 避免 run/decide 的循环依赖。 */
  const decideRef = useRef<(approved: boolean) => void>(() => {})
  const [model, setModel] = useState('')
  const [draft, setDraft] = useState('')
  /** 输入区 DOM：↑/↓ 回溯历史时读取光标位置，回填后复位光标。 */
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  /** 历史回溯游标：-1 表示未在浏览历史，否则指向 inputHistory 的下标。 */
  const historyCursorRef = useRef(-1)
  /** 进入历史浏览前暂存的草稿，↓ 越过最新一条时恢复。 */
  const stashedDraftRef = useRef('')
  /** 本次 draft 更新来自历史回填：提交后把光标移到末尾。 */
  const caretToEndRef = useRef(false)
  /** 命令提示里当前高亮的下标（↑/↓ 在提示项间移动，不复用历史回溯游标）。 */
  const [commandIndex, setCommandIndex] = useState(0)

  // 输入值写回 DOM 后再复位光标：历史回填移到末尾，选中 `@` 项后回到删除处。
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    if (caretToEndRef.current) {
      caretToEndRef.current = false
      el.setSelectionRange(el.value.length, el.value.length)
      return
    }
    if (mentionCaretRef.current === null) return
    const caret = mentionCaretRef.current
    mentionCaretRef.current = null
    el.setSelectionRange(caret, caret)
  }, [draft])

  /** 退出历史浏览，回到「输入的是草稿」的正常编辑态。 */
  const resetHistoryNav = useCallback(() => {
    historyCursorRef.current = -1
    stashedDraftRef.current = ''
  }, [])

  /** 本轮对话是否已上报首 token 事件（每轮只上报一次）。 */
  const firstTokenRef = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)

  const activeSession = getActive(store)
  const messages = activeSession?.messages ?? EMPTY_MESSAGES
  const bindings = activeSession?.bindings ?? EMPTY_BINDINGS

  /** 输入框里正在输入的 `@` 提及；null = 未触发。 */
  const [mention, setMention] = useState<MentionQuery | null>(null)
  /** 被 Esc 主动收起的提及起点：同一个 @ 不再自动重开，换新的 @ 才恢复。 */
  const mentionDismissedRef = useRef<number | null>(null)
  /** 提及菜单当前高亮下标。 */
  const [mentionIndex, setMentionIndex] = useState(0)
  /** 选中提及后要回填的光标位置（等受控值写回 DOM 后再设置选区）。 */
  const mentionCaretRef = useRef<number | null>(null)
  /** 绑定选项与绑定条共用同一份装配逻辑，保证两处可选范围一致。 */
  const {
    options: bindingOptions,
    loading: bindingLoading,
    failed: bindingFailed,
    load: loadBindingOptions,
  } = useAIBindingOptions(bindings)
  /** 已绑定的项：提及菜单里标记出来，选择已绑定项时只清掉 @ 文本、不重复添加。 */
  const boundKeys = useMemo(() => new Set(bindings.map(aiBindingKey)), [bindings])
  /** 提及候选：按关键词过滤 `空间/项目`；关键词为空时展示全部（上限 MENTION_RENDER_LIMIT）。 */
  const mentionMatches = useMemo(() => {
    if (!mention) return []
    const query = mention.query.trim().toLowerCase()
    const list = query
      ? bindingOptions.filter(
          (option) =>
            option.value.toLowerCase().includes(query) ||
            option.label.toLowerCase().includes(query),
        )
      : bindingOptions
    return list.slice(0, MENTION_RENDER_LIMIT)
  }, [bindingOptions, mention])
  /** 高亮项索引收敛：输入收窄后可能越界，读取时按当前候选数收敛。 */
  const activeMentionIndex =
    mentionMatches.length === 0 ? 0 : Math.min(mentionIndex, mentionMatches.length - 1)

  // 关键词变化后高亮回到第一条，避免沿用上一次的索引落到别的项目上。
  useEffect(() => {
    setMentionIndex(0)
  }, [mention?.query])

  const mentionActive = mention !== null
  // 提及菜单出现时按需拉一次空间/项目列表；已有数据直接复用。
  // 依赖布尔值而非 mention 对象：逐字输入不重复触发；load 身份稳定，失败也不会形成
  // 「失败 → 重渲染 → 再请求」死循环，关闭后重新打开 @ 时才显式重试。
  useEffect(() => {
    if (mentionActive) loadBindingOptions()
  }, [mentionActive, loadBindingOptions])

  /** 依据当前值与光标位置同步 `@` 提及状态；生成中/等待确认时不提供换绑入口（与绑定条置灰一致）。 */
  const syncMention = useCallback((value: string, caret: number) => {
    if (streamingRef.current || pendingRef.current !== null) {
      setMention(null)
      return
    }
    const parsed = parseMention(value, caret)
    if (!parsed) {
      mentionDismissedRef.current = null
      setMention(null)
      return
    }
    // Esc 收起后，同一个 @ 继续输入也不再弹回；删除或重新输入 @ 后才恢复。
    if (mentionDismissedRef.current === parsed.start) {
      setMention(null)
      return
    }
    mentionDismissedRef.current = null
    setMention(parsed)
  }, [])

  /** 收起提及菜单并清掉「被 Esc 抑制」标记：程序化改空草稿（发送/命令/常见问题）时用。 */
  const clearMention = useCallback(() => {
    mentionDismissedRef.current = null
    setMention(null)
  }, [])

  /** 当前会话已发送的用户消息（旧 → 新），↑/↓ 在这份列表上回溯。 */
  const inputHistory = useMemo(
    () =>
      messages
        .filter((message) => message.role === 'user')
        .map((message) => message.content ?? '')
        .filter((content) => content.trim() !== ''),
    [messages],
  )
  const inputHistoryRef = useRef(inputHistory)
  inputHistoryRef.current = inputHistory

  /**
   * 输入 `/` 时的命令提示：仅在「整条输入是一个命令前缀」时出现（`/`、`/cl`），
   * 输入已完成某条命令（`/clear`）或包含空格/路径（`/api/health`）时自动收起。
   */
  const commandMatches = useMemo(() => {
    const match = draft.trim().match(/^\/([a-z]*)$/i)
    if (!match) return []
    const prefix = match[1].toLowerCase()
    return SLASH_COMMANDS.filter((name) => name.startsWith(prefix) && name !== prefix)
  }, [draft])
  /** 高亮项：输入收窄后索引可能越界，读取时按当前候选数收敛，避免取到 undefined。 */
  const activeCommandIndex =
    commandMatches.length === 0 ? 0 : Math.min(commandIndex, commandMatches.length - 1)

  // 输入变化后高亮回到第一条，避免沿用上一次的索引落到别的命令上。
  useEffect(() => {
    setCommandIndex(0)
  }, [draft])

  // 切换会话后只回溯新会话的历史：游标与暂存草稿一并清空。
  useEffect(() => {
    resetHistoryNav()
  }, [activeSession?.id, resetHistoryNav])

  /** 写入会话列表：同步 ref 再更新 state，保证后续同步回调读到最新值。 */
  const applyStore = useCallback((next: ChatStore) => {
    storeRef.current = next
    setStore(next)
  }, [])

  /** 立即落盘当前会话列表（流结束、切会话、卸载时调用）。 */
  const persistNow = useCallback(() => {
    if (emailRef.current) saveChatStore(emailRef.current, storeRef.current)
  }, [])

  /** 重置单轮运行时状态（待确认、错误与首 token 标志），不影响消息本身。 */
  const resetRoundState = useCallback(() => {
    pendingRef.current = null
    setPending(null)
    setError(null)
    firstTokenRef.current = false
  }, [])

  /** 更新当前会话的消息：同步标题（首次用户消息）与最后更新时间。 */
  const setMessages = useCallback(
    (next: ChatMessageModel[]) => {
      const current = storeRef.current
      const active = getActive(current)
      if (!active || next === active.messages) return
      const updated: ChatSession = {
        ...active,
        messages: next,
        updatedAt: Date.now(),
        title: active.title || deriveSessionTitle(next),
      }
      applyStore({
        activeId: current.activeId,
        sessions: current.sessions.map((session) =>
          session.id === updated.id ? updated : session,
        ),
      })
    },
    [applyStore],
  )

  // 历史只加载一次每个用户：恢复后按 email 读取本地会话（同一用户不重复覆盖内存状态）。
  useEffect(() => {
    if (!email || historyEmailRef.current === email) return
    const switchingUser = historyEmailRef.current !== null
    historyEmailRef.current = email
    const stored = loadChatStore(email)
    const memoryEmpty = storeRef.current.sessions.every(
      (session) => session.messages.length === 0,
    )
    // 换账号时内存里的会话属于上一个人，同样必须用新账号的本地历史覆盖（不能因 memoryEmpty=false 跳过）
    if (stored.sessions.length > 0 && (memoryEmpty || switchingUser)) {
      // 本次是带上下文的入口（项目卡片「问 AI」等）：历史会话只挂进列表，当前会话
      // 仍只带本次入口绑定。否则异步就绪的历史恢复会把旧活跃会话顶上来，
      // 表现为「点 A 项目却默认绑定了上一次的项目」。
      if (initialBinding) {
        const session = makeSession([initialBinding])
        applyStore({ activeId: session.id, sessions: [session, ...stored.sessions] })
        return
      }
      applyStore(stored)
      return
    }
    // 换账号且新账号没有历史：丢掉上一个人的内存会话，从本次入口绑定（若有）开始。
    if (switchingUser) {
      const session = makeSession(initialBinding ? [initialBinding] : [])
      applyStore({ activeId: session.id, sessions: [session] })
    }
  }, [email, applyStore, initialBinding])

  // 会话变化后防抖落盘：流式增量不应该每个 token 都写一次 localStorage。
  useEffect(() => {
    if (!email || historyEmailRef.current !== email) return
    const timer = window.setTimeout(() => saveChatStore(email, store), 400)
    return () => window.clearTimeout(timer)
  }, [email, store])

  // 面板卸载时收口进行中的轮次并立即落盘，避免防抖计时器被取消导致最后一段内容丢失：
  // - 中止仍在进行的 SSE，避免关闭后后台继续读流；
  // - 等待中的写工具补一条「未执行」失败结果，避免重开后永久停在「执行中」，
  //   也保证后续请求的 tool_call 都有配对的 tool 结果。
  useEffect(
    () => () => {
      abortRef.current?.abort()
      const pendingConfirm = pendingRef.current
      pendingRef.current = null
      if (pendingConfirm) {
        const current = storeRef.current
        const active = getActive(current)
        const hasToolCall = active?.messages.some((message) =>
          message.tool_calls?.some((call) => call.id === pendingConfirm.id),
        )
        const hasToolResult = active?.messages.some(
          (message) =>
            message.role === 'tool' && message.tool_call_id === pendingConfirm.id,
        )
        if (active && hasToolCall && !hasToolResult) {
          const messages: ChatMessageModel[] = [
            ...active.messages,
            {
              role: 'tool',
              tool_call_id: pendingConfirm.id,
              content: i18n.t('ai.chat.toolClosedUnexecuted'),
              ok: false,
            },
          ]
          const updated: ChatSession = {
            ...active,
            messages,
            updatedAt: Date.now(),
            title: active.title || deriveSessionTitle(messages),
          }
          storeRef.current = {
            activeId: current.activeId,
            sessions: current.sessions.map((session) =>
              session.id === updated.id ? updated : session,
            ),
          }
        }
      }
      persistNow()
    },
    [i18n, persistNow],
  )

  // 新内容到达后滚到底部；面板无 DOM 的测试环境里 listRef 为空，跳过即可。
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, streaming, pending])

  /** 处理一帧 SSE 事件：文本追加、工具卡片更新、暂停确认与错误。 */
  const handleEvent = useCallback(
    (event: ChatEvent) => {
      switch (event.type) {
        case 'meta':
          setModel(event.model)
          break
        case 'delta':
          if (!firstTokenRef.current) {
            firstTokenRef.current = true
            reportAIUsage('chat_first_token')
          }
          setMessages(appendAssistantText(messagesRefOf(storeRef.current), event.text))
          break
        case 'tool_call':
          setMessages(upsertToolCall(messagesRefOf(storeRef.current), event))
          break
        case 'tool_result':
          setMessages(appendToolResult(messagesRefOf(storeRef.current), event))
          break
        case 'need_confirm':
          // 服务端回传的是已推进的完整对话状态：按 tool_call_id 合并保留本地工具结果标志后替换本地历史。
          setMessages(
            mergeToolOutcome(messagesRefOf(storeRef.current), event.pending.messages),
          )
          pendingRef.current = event.pending
          setPending(event.pending)
          // 免确认模式：本帧流结束后自动批准（不能在这里直接批准，active 流尚未收起）。
          if (autoApproveRef.current) autoConfirmRef.current = true
          break
        case 'error':
          setError(event.message)
          reportAIUsage('chat_error')
          break
        case 'done':
          reportAIUsage('chat_done')
          break
      }
    },
    [setMessages],
  )

  /** 跑一次 SSE 请求：统一管理 AbortController、错误兜底与「生成中」状态。 */
  const run = useCallback(
    async (starter: (signal: AbortSignal) => Promise<void>) => {
      const controller = new AbortController()
      abortRef.current = controller
      streamingRef.current = true
      firstTokenRef.current = false
      setStreaming(true)
      setError(null)
      try {
        await starter(controller.signal)
      } catch (e) {
        // 用户主动停止时 fetch 抛 AbortError：不是错误，保留已生成内容。
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e))
          reportAIUsage('chat_error')
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
          streamingRef.current = false
          setStreaming(false)
          persistNow()
          // need_confirm 帧结束后流已收口，此时才能发起下一次请求（decide 拒绝并发流）。
          // 用户已点「停止」时不自动批准：中断优先于免确认模式。
          const shouldAutoConfirm =
            !controller.signal.aborted && autoConfirmRef.current && pendingRef.current !== null
          autoConfirmRef.current = false
          if (shouldAutoConfirm) decideRef.current(true)
        }
      }
    },
    [persistNow],
  )

  /** 发送一条用户消息；生成中或等待确认时忽略。 */
  const send = useCallback(
    (text: string) => {
      const content = text.trim()
      if (!content || streamingRef.current || pendingRef.current) return
      const active = getActive(storeRef.current)
      if (!active) return
      const next = [...active.messages, { role: 'user', content } as ChatMessageModel]
      setMessages(next)
      resetHistoryNav()
      // 发送后正文清空，一并收起 `@` 菜单，避免菜单挂在空输入上。
      clearMention()
      setDraft('')
      void run((signal) =>
        streamChat(next, active.bindings, localeRef.current, signal, handleEvent),
      )
    },
    [clearMention, handleEvent, resetHistoryNav, run, setMessages],
  )

  /** 常见问题填充属于新输入而非历史回溯：先退出浏览态，避免 ↑ 拿到错位的游标。 */
  const fillDraft = useCallback(
    (value: string) => {
      resetHistoryNav()
      // 填充的是完整问题文本，不是 `@` 编辑态：收起可能残留的提及菜单。
      clearMention()
      setDraft(value)
    },
    [clearMention, resetHistoryNav],
  )

  /** 提交写工具确认结果；消息数组原样回传 need_confirm 帧里的状态。 */
  const decide = useCallback(
    (approved: boolean) => {
      const current = pendingRef.current
      if (!current || streamingRef.current) return
      const activeBindings = getActive(storeRef.current)?.bindings ?? EMPTY_BINDINGS
      pendingRef.current = null
      setPending(null)
      void run((signal) =>
        streamConfirm(
          current.ticket,
          approved,
          current.messages,
          activeBindings,
          localeRef.current,
          signal,
          handleEvent,
        ),
      )
    },
    [handleEvent, run],
  )
  // 自动批准复用 decide：它的并发/票据清理逻辑与手动点击完全一致。
  useEffect(() => {
    decideRef.current = decide
  }, [decide])

  /** 停止生成：中断 SSE，保留已收到的内容。 */
  const stop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  /** 免确认开关：切换即按当前用户持久化，刷新或重新打开面板后保持上次选择。 */
  const toggleAutoApprove = useCallback((enabled: boolean) => {
    setAutoApprove(enabled)
    if (emailRef.current) saveAutoApprove(emailRef.current, enabled)
  }, [])

  /** 开新对话：有内容时另起一段会话（旧会话保留在历史里）；已是空会话则只关闭历史面板。 */
  const newChat = useCallback(() => {
    if (streamingRef.current || pendingRef.current) return
    setHistoryOpen(false)
    const active = getActive(storeRef.current)
    if (!active || active.messages.length === 0) return
    const session = makeSession(active.bindings)
    const current = storeRef.current
    resetRoundState()
    applyStore({ activeId: session.id, sessions: [session, ...current.sessions] })
  }, [applyStore, resetRoundState])

  /**
   * 删除指定会话（历史面板逐条删除 / 删除当前会话共用）：
   * 删除的是当前会话时切到最近一段剩余会话；全部删光则回到空白会话（沿用被删会话的绑定）。
   */
  const deleteSession = useCallback(
    (id: string) => {
      if (streamingRef.current || pendingRef.current) return
      const current = storeRef.current
      const target = current.sessions.find((session) => session.id === id)
      if (!target) return
      const remaining = current.sessions.filter((session) => session.id !== id)
      if (current.activeId !== id) {
        applyStore({ ...current, sessions: remaining })
        return
      }
      resetRoundState()
      const latest = remaining
        .filter((session) => session.messages.length > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
      if (latest) {
        applyStore({ activeId: latest.id, sessions: remaining })
        return
      }
      const session = makeSession(target.bindings)
      applyStore({ activeId: session.id, sessions: [session] })
    },
    [applyStore, resetRoundState],
  )

  /** 删除当前会话：空会话无事可删，忽略；有内容时同样要过二次确认。 */
  const clearChat = useCallback(() => {
    if (streamingRef.current || pendingRef.current) return
    const active = getActive(storeRef.current)
    if (!active || active.messages.length === 0) return
    setDeleteTarget(active.id)
  }, [])

  /** 命令用的一键清除：输入 `/clear` 已是明确意图，直接删除当前会话，不再弹确认框。 */
  const clearChatNow = useCallback(() => {
    if (streamingRef.current || pendingRef.current) return
    const active = getActive(storeRef.current)
    if (!active || active.messages.length === 0) return
    deleteSession(active.id)
  }, [deleteSession])

  /** 执行内置命令：/new 新建对话；/clear 直接清除当前会话（无二次确认）。 */
  const runSlashCommand = useCallback(
    (command: SlashCommand) => {
      if (command === 'new') {
        newChat()
        return
      }
      clearChatNow()
    },
    [newChat, clearChatNow],
  )

  /** 执行命令：清空草稿并交给与按钮一致的处理；生成中/等待确认时保留草稿不执行。 */
  const executeCommand = useCallback(
    (command: SlashCommand) => {
      if (streamingRef.current || pendingRef.current) return
      resetHistoryNav()
      clearMention()
      setDraft('')
      runSlashCommand(command)
    },
    [clearMention, resetHistoryNav, runSlashCommand],
  )

  /** 提交输入框：命中内置命令就在本地执行（不发给模型），否则按普通问题发送。 */
  const submitDraft = useCallback(() => {
    const command = parseSlashCommand(draft)
    if (!command) {
      send(draft)
      return
    }
    executeCommand(command)
  }, [draft, executeCommand, send])

  /** Enter 与「发送」按钮共用：命令提示展开时执行高亮项，避免把半截 `/` 当消息发给模型。 */
  const submitInput = useCallback(() => {
    const picked = commandMatches[activeCommandIndex]
    if (picked) {
      executeCommand(picked)
      return
    }
    submitDraft()
  }, [activeCommandIndex, commandMatches, executeCommand, submitDraft])

  /** 切换历史会话：恢复该会话的消息与绑定（生成中/等待确认时禁止切换）。 */
  const switchSession = useCallback(
    (id: string) => {
      if (streamingRef.current || pendingRef.current) return
      const current = storeRef.current
      if (id === current.activeId) {
        setHistoryOpen(false)
        return
      }
      if (!current.sessions.some((session) => session.id === id)) return
      resetRoundState()
      applyStore({ ...current, activeId: id })
      setHistoryOpen(false)
    },
    [applyStore, resetRoundState],
  )

  /**
   * 换绑语义：空会话原地更新绑定；已有内容时另开一段新会话，旧会话保留在历史里，
   * 避免旧消息被模型当作既定上下文继续在旧范围上操作。
   * 生成中/等待确认时禁止换绑（绑定条同步置灰），避免打断进行中的轮次。
   */
  const handleBindingsChange = useCallback(
    (next: AIBinding[]) => {
      if (streamingRef.current || pendingRef.current) return
      const current = storeRef.current
      const active = getActive(current)
      if (!active || sameBindings(active.bindings, next)) return
      if (active.messages.length === 0) {
        const updated: ChatSession = { ...active, bindings: next, updatedAt: Date.now() }
        applyStore({
          activeId: current.activeId,
          sessions: current.sessions.map((session) =>
            session.id === updated.id ? updated : session,
          ),
        })
        return
      }
      const session = makeSession(next)
      resetRoundState()
      setHistoryOpen(false)
      applyStore({ activeId: session.id, sessions: [session, ...current.sessions] })
      toast.info(t('ai.chat.bindingSwitched'))
    },
    [applyStore, resetRoundState, t],
  )

  /**
   * 选中 `@` 提及项：删掉输入里的 `@关键词`，把该空间/项目加入当前绑定。
   * 绑定是输入区 chips 的唯一来源：选中后 chip 立即出现在输入框内，正文保持纯问题文本，
   * 不再往消息里写 `@文本`（避免同一绑定被「正文 + bindings」双信号下发给模型）。
   * 已绑定的项不重复添加；换绑语义完全复用 handleBindingsChange。
   */
  const pickMention = useCallback(
    (value: string) => {
      if (!mention) return
      if (streamingRef.current || pendingRef.current !== null) return
      // 光标可能停在 @token 中间：吞掉该 token 剩余非空白部分，避免选完绑定后残留半截关键词
      const caret = mention.start + 1 + mention.query.length
      const tailLen = draft.slice(caret).match(/^\S*/)?.[0].length ?? 0
      const before = draft.slice(0, mention.start)
      const after = draft.slice(caret + tailLen)
      mentionCaretRef.current = before.length
      mentionDismissedRef.current = null
      setMention(null)
      // 行首或 before 以空白结尾时，吞掉 after 的前导空白，避免留下前导/双空格
      setDraft(
        before + (before === '' || /\s$/.test(before) ? after.replace(/^\s+/, '') : after),
      )
      resetHistoryNav()
      if (!bindings.some((item) => aiBindingKey(item) === value)) {
        handleBindingsChange([...bindings, toBinding(value)])
      }
    },
    [bindings, draft, handleBindingsChange, mention, resetHistoryNav],
  )

  /**
   * 点击输入区「@ 绑定」入口：在光标处补一个 `@` 并展开提及菜单（与手动输入 @ 同一状态机）。
   * 光标前不是空白时补一个空格，避免 `foo@` 被邮箱规则当成普通文本。
   */
  const openMentionPicker = useCallback(() => {
    if (streamingRef.current || pendingRef.current !== null) return
    // 菜单已展开时不再重复插入 @，只把焦点交回输入框（避免连点按钮堆出多个 @）。
    if (mention) {
      textareaRef.current?.focus()
      return
    }
    const el = textareaRef.current
    const start = el?.selectionStart ?? draft.length
    const end = el?.selectionEnd ?? start
    const needsSpace = start > 0 && !/\s/.test(draft[start - 1])
    const prefix = needsSpace ? ' @' : '@'
    setDraft(draft.slice(0, start) + prefix + draft.slice(end))
    mentionCaretRef.current = start + prefix.length
    mentionDismissedRef.current = null
    setMention({ start: start + (needsSpace ? 1 : 0), query: '' })
    resetHistoryNav()
    el?.focus()
  }, [draft, mention, resetHistoryNav])

  // 场景入口：按 nonce 只处理一次新上下文（追加绑定 + 自动发送问题）。
  // 与手动换绑同语义：新增绑定且已有历史时另起会话，保证首条问题只按新范围作答。
  const handledEntryRef = useRef<number | null>(null)
  useEffect(() => {
    if (!open || handledEntryRef.current === entryNonce) return
    // 生成中/等待确认时先不消费入口：流结束后本 effect 会因 streaming/pending 变化重跑再补送，
    // 避免命令面板带来的提示词在 send 的并发守卫处被静默丢弃
    if (streamingRef.current || pendingRef.current !== null) return
    handledEntryRef.current = entryNonce
    if (initialBinding) {
      const current = storeRef.current
      const active = getActive(current)
      const alreadyBound = active?.bindings.some(
        (item) => aiBindingKey(item) === aiBindingKey(initialBinding),
      )
      if (active && !alreadyBound) {
        const nextBindings = [...active.bindings, initialBinding]
        if (active.messages.length > 0) {
          const session = makeSession(nextBindings)
          resetRoundState()
          setHistoryOpen(false)
          applyStore({ activeId: session.id, sessions: [session, ...current.sessions] })
        } else {
          const updated: ChatSession = {
            ...active,
            bindings: nextBindings,
            updatedAt: Date.now(),
          }
          applyStore({
            activeId: current.activeId,
            sessions: current.sessions.map((session) =>
              session.id === updated.id ? updated : session,
            ),
          })
        }
      }
    }
    const prompt = normalizePrompt(initialPrompt)
    if (prompt) send(prompt)
  }, [
    open,
    entryNonce,
    initialBinding,
    initialPrompt,
    send,
    applyStore,
    resetRoundState,
    streaming,
    pending,
  ])

  /** tool_call_id → 结果：内容与 ok 均取自 tool 消息（历史数据缺 ok 时按成功兜底）。 */
  const outcomes = useMemo(() => {
    const map: Record<string, ToolOutcome> = {}
    for (const message of messages) {
      if (message.role === 'tool' && message.tool_call_id) {
        map[message.tool_call_id] = {
          ok: message.ok ?? true,
          content: message.content ?? '',
        }
      }
    }
    return map
  }, [messages])

  /** 历史面板只展示有内容的会话，按最后更新时间倒序。 */
  const historySessions = useMemo(
    () =>
      store.sessions
        .filter((session) => session.messages.length > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [store.sessions],
  )

  /** 待删除会话（对话框标题需要显示它的标题）。 */
  const deleteTargetSession =
    store.sessions.find((session) => session.id === deleteTarget) ?? null

  if (!open) return null

  return (
    <Dialog
      open={open}
      // 非模态（与项目详情弹窗一致）：不锁页面交互，只保留 X 关闭。
      modal={false}
      onOpenChange={(next) => !next && onClose()}
    >
      <DialogContent
        {...dnd.contentProps}
        showOverlay={false}
        // 打开面板即聚焦输入框（压住 Radix 默认聚焦内容容器/关闭按钮的行为）。
        // 拖动、滚轮等非输入交互不受影响；等待写工具确认时 textarea 已 disabled，焦点自然落空。
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          textareaRef.current?.focus()
        }}
        onPointerDownOutside={(e) => e.preventDefault()}
        onFocusOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        style={dnd.contentStyle}
        className="flex h-[78vh] flex-col gap-0 p-0 sm:max-w-3xl"
      >
        <DialogHeader className="flex-row items-center justify-between gap-2 border-b border-line px-4 py-3 pr-14">
          <DialogTitle
            {...dnd.dragHandleProps}
            className="flex min-w-0 cursor-move items-center gap-2 text-[15px] font-semibold text-ink"
          >
            <AISparklesIcon className="shrink-0 text-primary" />
            <span className="truncate">{assistantTitle ?? t('ai.open')}</span>
            {model && (
              <span className="truncate rounded bg-raised px-1.5 py-0.5 text-[10px] font-normal text-mute">
                {model}
              </span>
            )}
          </DialogTitle>
          <div className="relative z-20 flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={newChat}
              disabled={streaming || pending !== null}
              title={t('ai.chat.newChatHint')}
            >
              <Icon name="plus" />
              {t('ai.chat.newChat')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setHistoryOpen((value) => !value)}
              disabled={streaming || pending !== null}
              title={t('ai.chat.historyHint')}
              aria-expanded={historyOpen}
            >
              <Icon name="clock" />
              {t('ai.chat.history')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={clearChat}
              disabled={streaming || pending !== null}
              title={t('ai.chat.clearChatHint')}
              // 删除当前会话：用危险色 hover 作区分（历史里其他会话不受影响）。
              className="text-mute hover:text-destructive"
            >
              <Icon name="trash" />
              {t('ai.chat.clearChat')}
            </Button>
          </div>
        </DialogHeader>

        {historyOpen && (
          <AIChatHistoryPanel
            sessions={historySessions}
            activeId={store.activeId}
            disabled={streaming || pending !== null}
            onSwitch={switchSession}
            onDelete={setDeleteTarget}
          />
        )}

        {/* 逐条删除会话需二次确认：删除即从本地存储移除，不可恢复。 */}
        <AIChatDeleteConfirmDialog
          open={deleteTarget !== null}
          zIndex={deleteDialogZ}
          sessionTitle={deleteTargetSession?.title || t('ai.chat.untitled')}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            const target = deleteTarget
            setDeleteTarget(null)
            if (target) deleteSession(target)
          }}
        />

        <AIChatMessageList
          listRef={listRef}
          messages={messages}
          outcomes={outcomes}
          pendingId={pending?.id}
          streaming={streaming}
          onFill={fillDraft}
        />

        {error && (
          <div className="mx-4 mb-2 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
            <Icon name="warning-fill" className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        {pending && (
          <AIChatConfirmCard pending={pending} streaming={streaming} onDecide={decide} />
        )}

        <AIChatComposer
          bindings={bindings}
          onBindingsChange={handleBindingsChange}
          streaming={streaming}
          pending={pending}
          commandMatches={commandMatches}
          activeCommandIndex={activeCommandIndex}
          onCommandHover={setCommandIndex}
          onExecuteCommand={executeCommand}
          mention={mention}
          mentionMatches={mentionMatches}
          activeMentionIndex={activeMentionIndex}
          boundKeys={boundKeys}
          bindingLoading={bindingLoading}
          bindingFailed={bindingFailed}
          onMentionHover={setMentionIndex}
          onPickMention={pickMention}
          textareaRef={textareaRef}
          draft={draft}
          onDraftChange={setDraft}
          syncMention={syncMention}
          mentionDismissedRef={mentionDismissedRef}
          onDismissMention={() => setMention(null)}
          inputHistoryRef={inputHistoryRef}
          historyCursorRef={historyCursorRef}
          stashedDraftRef={stashedDraftRef}
          caretToEndRef={caretToEndRef}
          clearMention={clearMention}
          submitInput={submitInput}
          openMentionPicker={openMentionPicker}
          autoApprove={autoApprove}
          onToggleAutoApprove={toggleAutoApprove}
          stop={stop}
        />

        {/* 四边拖拽移动 + 八向缩放：与项目详情弹窗共用同一外框（不只标题栏能拖） */}
        <DialogDragFrame dnd={dnd} />
      </DialogContent>
    </Dialog>
  )
}
