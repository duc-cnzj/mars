import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'
import { buildPages } from '@/lib/pagination'
import { cn } from '@/lib/utils'
import { Icon } from '@/components/Icons'
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
} from '@/components/ui/shadcn/pagination'
import { PAGE_SIZE } from './workbenchLayout'
import { workbenchPageHref, type WorkbenchTab } from './workbenchQuery'

/**
 * 工作台底栏：分页控件 / 键盘翻页提示 / 拖拽排序提示 / 结果数。
 * 关注 Tab 可拖拽时 sticky 吸底，保证拖拽提示与数量始终可见。
 */
export function WorkbenchFooter({
  tab,
  page,
  totalPages,
  count,
  onPage,
  sortable,
  itemsCount,
  search,
}: {
  tab: WorkbenchTab
  page: number
  totalPages: number
  count: number
  onPage: (page: number) => void
  sortable: boolean
  itemsCount: number
  /** 当前地址栏查询串：分页 href 以其为底合并 page，中键新标签/复制链接不丢筛选 */
  search: string
}) {
  const { t } = useTranslation()
  if (itemsCount === 0) return null
  const pageItems = buildPages(page, totalPages)
  return (
    <div
      className={cn(
        'flex items-center justify-end gap-2',
        sortable &&
          'sticky bottom-0 z-20 -mx-4 border-t border-line/60 bg-bg/85 px-4 py-2.5 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10',
      )}
    >
      {tab === 'all' && count > PAGE_SIZE && (
        <>
          {/* 键盘翻页提示：⌘/Ctrl + ←/→ 仅在全部空间页生效（mac 显 ⌘，win/linux 显 Ctrl；移动端无实体键盘隐藏） */}
          <span className="hidden items-center gap-1.5 text-[11px] text-faint sm:flex">
            <kbd className="flex h-5 items-center gap-0.5 whitespace-nowrap rounded border border-line bg-raised px-1 font-mono text-[10px] leading-none text-mute">
              {isMac ? <span className="font-sans text-[11px]">⌘</span> : <span>Ctrl</span>}←
            </kbd>
            <kbd className="flex h-5 items-center gap-0.5 whitespace-nowrap rounded border border-line bg-raised px-1 font-mono text-[10px] leading-none text-mute">
              {isMac ? <span className="font-sans text-[11px]">⌘</span> : <span>Ctrl</span>}→
            </kbd>
            {t('workbench.pageTurnTip')}
          </span>
          {/* m-0 覆盖 Pagination 基类 mx-auto：否则在 justify-end 行里 nav 会居中、
              把左侧键盘提示顶到页面最左，无法紧贴分页 */}
          <Pagination className="w-fit m-0">
            <PaginationContent>
              <PaginationItem>
                {/* 用 PaginationLink 而非 PaginationPrevious/Next：shadcn 那两个硬编码
                    英文 "Previous/Next" 文案，双语应用需自行本地化（aria-label + href 语义） */}
                <PaginationLink
                  href={page > 1 ? workbenchPageHref(search, page - 1) : undefined}
                  aria-label={t('common.previousPage')}
                  aria-disabled={page <= 1 || undefined}
                  className={cn(page <= 1 && 'pointer-events-none opacity-50')}
                  onClick={(e) => {
                    e.preventDefault()
                    if (page > 1) onPage(page - 1)
                  }}
                >
                  <Icon name="chevron-left" className="size-4" />
                </PaginationLink>
              </PaginationItem>
              {pageItems.map((item, i) =>
                item === '...' ? (
                  <PaginationEllipsis key={`ellipsis-${i}`} />
                ) : (
                  <PaginationItem key={item}>
                    <PaginationLink
                      href={workbenchPageHref(search, item)}
                      isActive={item === page}
                      onClick={(e) => {
                        e.preventDefault()
                        onPage(item)
                      }}
                    >
                      {item}
                    </PaginationLink>
                  </PaginationItem>
                ),
              )}
              <PaginationItem>
                <PaginationLink
                  href={page < totalPages ? workbenchPageHref(search, page + 1) : undefined}
                  aria-label={t('common.nextPage')}
                  aria-disabled={page >= totalPages || undefined}
                  className={cn(page >= totalPages && 'pointer-events-none opacity-50')}
                  onClick={(e) => {
                    e.preventDefault()
                    if (page < totalPages) onPage(page + 1)
                  }}
                >
                  <Icon name="chevron-right" className="size-4" />
                </PaginationLink>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </>
      )}
      {/* 关注 Tab 无搜索时展示拖拽排序提示（有可排序卡片才提示） */}
      {sortable && (
        <span className="hidden items-center gap-1 font-mono text-[11px] text-faint sm:flex">
          <Icon name="grip-vertical" className="size-3" />
          {t('workbench.dragSortTip')}
        </span>
      )}
      <span className="font-mono text-[11px] text-faint">
        {tab === 'all' && count > PAGE_SIZE
          ? t('workbench.pagination', { count, totalPages })
          : t('workbench.searchResultCount', { count })}
      </span>
    </div>
  )
}
