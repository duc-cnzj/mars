import { useTranslation } from 'react-i18next'

/** 提及菜单候选项（与 useAIBindingOptions 的选项结构兼容）。 */
export interface MentionOption {
  value: string
  label: string
}

/**
 * 输入 `@` 时的绑定提及菜单：↑/↓ 选择、Enter/Tab 确认、Esc 收起，点击等同选中。
 * 空候选时展示加载/失败/无匹配提示；已绑定项右侧标记「已绑定」。
 */
export function AIChatMentionMenu({
  matches,
  activeIndex,
  boundKeys,
  loading,
  failed,
  onHover,
  onPick,
}: {
  matches: readonly MentionOption[]
  activeIndex: number
  boundKeys: Set<string>
  loading: boolean
  failed: boolean
  onHover: (index: number) => void
  onPick: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div data-slot="ai-mention-menu" className="border-b border-line p-1">
      <p className="px-2 py-1 text-[11px] font-medium text-primary">
        {t('ai.chat.mentionLabel')}
      </p>
      {matches.length === 0 ? (
        <p className="px-2 py-1.5 text-[12px] text-faint">
          {loading
            ? t('common.loading')
            : failed
              ? t('ai.bindingLoadFailed')
              : t('ai.chat.mentionEmpty')}
        </p>
      ) : (
        <ul aria-label={t('ai.chat.mentionLabel')} className="max-h-64 overflow-y-auto">
          {matches.map((option, index) => (
            <li key={option.value}>
              <button
                type="button"
                aria-current={index === activeIndex ? 'true' : undefined}
                // 阻止默认 focus 转移，选择后输入框仍保持焦点
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onHover(index)}
                onClick={() => onPick(option.value)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] transition-colors ${
                  index === activeIndex
                    ? 'bg-accent text-ink'
                    : 'text-mute hover:bg-accent hover:text-ink'
                }`}
              >
                {/* 空间/项目名完整显示：长文本换行，不做省略号截断 */}
                <span className="min-w-0 flex-1 break-words">{option.label}</span>
                {boundKeys.has(option.value) && (
                  <span className="shrink-0 text-[11px] text-faint">
                    {t('ai.chat.mentionBound')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
