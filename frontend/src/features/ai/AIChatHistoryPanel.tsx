import { useTranslation } from 'react-i18next'
import { humanizeDateTime } from '@/lib/humanizeDateTime'
import { Icon } from '@/components/Icons'
import type { ChatSession } from './chatStorage'

/**
 * 历史会话面板：列出有内容的会话（按更新时间倒序），点击切换、右侧删除需上层二次确认。
 * 纯展示组件，状态与持久化由 AIChatLauncher 持有。
 */
export function AIChatHistoryPanel({
  sessions,
  activeId,
  disabled,
  onSwitch,
  onDelete,
}: {
  sessions: ChatSession[]
  activeId: string | null
  disabled: boolean
  onSwitch: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="max-h-56 shrink-0 overflow-y-auto border-b border-line bg-raised/40 px-2 py-2">
      <p className="px-2 pb-1 text-[11px] text-faint">{t('ai.chat.historyHint')}</p>
      {sessions.length === 0 ? (
        <p className="px-2 py-3 text-center text-[12px] text-mute">
          {t('ai.chat.historyEmpty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {/* 行右侧让出 24px（容器 px-2 + 行 pr-4），避免删除按钮压在对话框右边缘的移动手势条下面。 */}
          {sessions.map((session) => (
            <li
              key={session.id}
              className={`flex items-center gap-1 rounded-md pr-4 transition-colors hover:bg-primary/10 ${
                session.id === activeId ? 'bg-primary/10' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => onSwitch(session.id)}
                disabled={disabled}
                className={`flex min-w-0 flex-1 items-center justify-between gap-3 px-2 py-1.5 text-left text-[12px] disabled:cursor-not-allowed disabled:opacity-60 ${
                  session.id === activeId ? 'font-medium text-ink' : 'text-mute'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {session.title || t('ai.chat.untitled')}
                </span>
                <span className="shrink-0 text-[11px] text-faint">
                  {humanizeDateTime(session.updatedAt)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onDelete(session.id)}
                disabled={disabled}
                title={t('ai.chat.deleteSession')}
                aria-label={`${t('ai.chat.deleteSession')}：${
                  session.title || t('ai.chat.untitled')
                }`}
                className="shrink-0 rounded p-1 text-faint transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Icon name="trash" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
