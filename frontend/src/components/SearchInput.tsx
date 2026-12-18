import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { registerPageSearch } from '@/lib/pageSearch'
import { Input } from '@/components/ui/shadcn/input'
import { Kbd } from '@/components/ui/Kbd'
import { Icon } from './Icons'

/**
 * 通用搜索框：左侧放大镜 + 右侧快捷键徽标（`/`）/ 有值时变清除按钮。
 * 挂载时注册到全局页面搜索注册表，由 AppLayout 的单一键盘分发器响应 `/` 聚焦本框。
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  size = 'md',
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  /** sm：紧凑工具栏用（h-8 + 更小内边距）；md：常规整页工具栏用（h-9） */
  size?: 'sm' | 'md'
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLInputElement>(null)

  // 注册到页面搜索注册表：`/` 由全局分发器统一处理（避免多实例各自挂 window 监听抢焦点）
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return registerPageSearch(el)
  }, [])

  const hasValue = value.length > 0

  return (
    <div className={cn('relative', className)}>
      <Icon
        name="search"
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 text-faint',
          size === 'sm' ? 'left-2.5 size-3.5' : 'left-3 size-4',
        )}
      />
      <Input
        ref={ref}
        aria-label={t('common.search')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
          if (hasValue) {
            // 有值：Esc 清空并保持焦点，阻止冒泡避免连带关闭外层弹窗/面板
            e.preventDefault()
            e.stopPropagation()
            onChange('')
            return
          }
          e.currentTarget.blur()
        }}
        placeholder={placeholder}
        className={cn(
          // shadcn 基座（bg-transparent / md:text-sm / placeholder:text-ink/30 /
          // transition-[color,box-shadow]）在 v4 排序里会后于本组覆盖类，需用 ! 强制；
          // 圆角/边框/内边距/focus bg 已确认能自然胜出。focus ring 沿用基座 ring-[3px] ring-ring/50 保持全站一致。
          // 右侧徽标改为单字符 `/`，预留空间按清除按钮与徽标尺寸收敛
          size === 'sm'
            ? 'h-8 rounded-lg border-line !bg-raised/60 pl-8 pr-9 !text-[12px]'
            : 'h-9 rounded-lg border-line !bg-raised/60 pl-9 pr-10 !text-[13px]',
          'placeholder:!text-ink/30 !transition-[border-color,background-color,box-shadow] duration-150',
          'hover:border-line-strong',
          'focus-visible:bg-surface',
        )}
      />
      {hasValue ? (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          onClick={() => {
            onChange('')
            ref.current?.focus()
          }}
          className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-faint transition-colors hover:bg-raised hover:text-ink"
        >
          <Icon name="close" className="size-3.5" />
        </button>
      ) : (
        <button
          type="button"
          aria-label={t('common.focusSearch')}
          onClick={() => ref.current?.focus()}
          className="absolute right-2.5 top-1/2 -translate-y-1/2"
        >
          <Kbd className="text-[11px]">/</Kbd>
        </button>
      )}
    </div>
  )
}
