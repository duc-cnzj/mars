import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { formatArguments } from './ChatMessage'
import type { ChatPendingConfirm } from './aiChatApi'

/**
 * 写工具确认卡：展示待执行的工具名/参数摘要，用户批准或拒绝后继续同一轮对话。
 * 流式未收口时按钮置灰（need_confirm 帧后服务端立即收流，此时 decide 会忽略提交）。
 */
export function AIChatConfirmCard({
  pending,
  streaming,
  onDecide,
}: {
  pending: ChatPendingConfirm
  streaming: boolean
  onDecide: (approved: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="mx-4 mb-2 rounded-lg border border-primary/50 bg-primary/5 p-3">
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
        <Icon name="shield" />
        {t('ai.chat.confirmTitle')}
      </p>
      <p className="mt-1 break-words text-[12px] text-ink">
        {pending.summary || pending.name}
      </p>
      <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-surface px-2 py-1 text-[11px] leading-snug text-mute">
        {formatArguments(pending.arguments)}
      </pre>
      <p className="mt-1 text-[11px] text-mute">{t('ai.chat.confirmHint')}</p>
      <div className="mt-2 flex justify-end gap-2">
        {/* need_confirm 帧之后服务端立即收流：本轮流未收口前 decide 会忽略提交，
            按钮同步置灰，避免用户点了却没有反应。 */}
        <Button size="xs" variant="outline" onClick={() => onDecide(false)} disabled={streaming}>
          {t('ai.chat.reject')}
        </Button>
        <Button size="xs" onClick={() => onDecide(true)} disabled={streaming}>
          {t('ai.chat.approve')}
        </Button>
      </div>
    </div>
  )
}
