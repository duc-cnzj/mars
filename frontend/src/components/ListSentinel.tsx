import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'

/**
 * 无限滚动列表底部哨兵：追加中显示加载文案，追加失败显示「重试」按钮（防 Observer 自动死循环），
 * 全部加载完显示到底文案。Ref 挂在外层 div 上，由调用页的 IntersectionObserver 观察。
 */
export function ListSentinel({
  sentinelRef,
  loadingMore,
  loadMoreError,
  hasMore,
  hasItems,
  onRetry,
}: {
  sentinelRef: RefObject<HTMLDivElement>
  loadingMore: boolean
  loadMoreError: boolean
  hasMore: boolean
  hasItems: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()
  return (
    <div ref={sentinelRef} className="flex h-10 items-center justify-center gap-2">
      {loadingMore ? (
        <span className="flex items-center gap-1.5 text-[12px] text-mute">
          <Icon name="loader" className="animate-spin text-[13px]" />
          {t('common.loadingMore')}
        </span>
      ) : loadMoreError && hasItems && hasMore ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <Icon name="refresh" className="size-3.5" />
          {t('common.retry')}
        </Button>
      ) : hasItems && !hasMore ? (
        <span className="text-[12px] text-faint">{t('common.noMore')}</span>
      ) : null}
    </div>
  )
}
