import { useTranslation } from 'react-i18next'
import { Icon } from './Icons'

/** 单条生效筛选条件：label 展示在 chip 上，点击移除执行 onRemove。 */
interface ActiveFilterItem {
  key: string
  label: string
  onRemove: () => void
}

/**
 * 当前生效筛选条件汇总条：多条件（搜索/状态/多选标签等）叠加时集中展示，
 * 每个 chip 可单独移除，并提供「清除全部」一键复位；无条件时不渲染。
 */
export function ActiveFilterBar({
  items,
  onClearAll,
}: {
  items: ActiveFilterItem[]
  onClearAll: () => void
}) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className="text-faint">{t('common.currentFilters')}</span>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.onRemove}
          aria-label={t('common.removeFilter', { label: item.label })}
          className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2 py-0.5 text-primary transition-colors hover:border-primary"
        >
          <span className="max-w-[200px] truncate">{item.label}</span>
          <Icon name="close" className="size-3 shrink-0" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="ml-1 cursor-pointer text-faint underline-offset-2 transition-colors hover:text-primary hover:underline"
      >
        {t('common.clearFilters')}
      </button>
    </div>
  )
}
