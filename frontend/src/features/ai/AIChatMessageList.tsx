import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { AIQuickPrompts } from './AIQuickPrompts'
import { ChatMessage, type ToolOutcome } from './ChatMessage'
import type { ChatMessage as ChatMessageModel } from './aiChatApi'

/** 生成中的三点提示（等待首 token 或工具执行期间）。 */
function TypingIndicator() {
  return (
    <div className="flex items-center gap-1.5 px-1 text-[12px] text-mute" aria-live="polite">
      <span className="size-1.5 animate-pulse rounded-full bg-primary" />
      <span className="size-1.5 animate-pulse rounded-full bg-primary [animation-delay:150ms]" />
      <span className="size-1.5 animate-pulse rounded-full bg-primary [animation-delay:300ms]" />
    </div>
  )
}

/**
 * 对话消息列表区：空态（标题 + 常见问题）或逐条 ChatMessage + 流式指示。
 * 列表滚动容器 ref 由上层持有（用于新消息滚动到底）。
 */
export function AIChatMessageList({
  listRef,
  messages,
  outcomes,
  pendingId,
  streaming,
  onFill,
}: {
  listRef: RefObject<HTMLDivElement>
  messages: ChatMessageModel[]
  outcomes: Record<string, ToolOutcome>
  pendingId: string | undefined
  streaming: boolean
  onFill: (prompt: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {messages.length === 0 && !streaming ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
          <div className="space-y-1">
            <p className="text-[15px] font-medium text-ink">{t('ai.chat.emptyTitle')}</p>
            <p className="text-[12px] text-mute">{t('ai.chat.emptyHint')}</p>
          </div>
          <AIQuickPrompts onFill={onFill} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {messages.map((message, index) => (
            <ChatMessage
              key={`${index}-${message.role}-${message.tool_call_id ?? ''}`}
              message={message}
              outcomes={outcomes}
              pendingId={pendingId}
            />
          ))}
          {streaming && <TypingIndicator />}
        </div>
      )}
    </div>
  )
}
