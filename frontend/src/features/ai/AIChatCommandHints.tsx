import { useTranslation } from 'react-i18next'
import { SLASH_COMMAND_HINT_KEYS, type SlashCommand } from './aiChatHelpers'

/**
 * 输入 `/` 时的命令提示：↑/↓ 选择、Enter 执行、点击等同选中执行。
 * 高亮项用 aria-current 标注；用原生 button 语义，读屏可直接激活。
 */
export function AIChatCommandHints({
  matches,
  activeIndex,
  onHover,
  onExecute,
}: {
  matches: readonly SlashCommand[]
  activeIndex: number
  onHover: (index: number) => void
  onExecute: (name: SlashCommand) => void
}) {
  const { t } = useTranslation()
  return (
    <ul aria-label={t('ai.chat.commandHintLabel')} className="border-b border-line p-1">
      {matches.map((name, index) => (
        <li key={name}>
          <button
            type="button"
            // 高亮项用 aria-current 标注；用原生 button 语义，读屏可直接激活
            aria-current={index === activeIndex ? 'true' : undefined}
            // 阻止默认 focus 转移，执行后输入框仍保持焦点
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onExecute(name)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] transition-colors ${
              index === activeIndex
                ? 'bg-accent text-ink'
                : 'text-mute hover:bg-accent hover:text-ink'
            }`}
          >
            <span className="font-mono text-ink">{`/${name}`}</span>
            <span className="min-w-0 truncate">{t(SLASH_COMMAND_HINT_KEYS[name])}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
