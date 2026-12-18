import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import { SearchInput } from '@/components/SearchInput'
import type { WorkbenchTab } from './workbenchQuery'

/**
 * 工作台工具栏：Tab 切换 + 搜索/刷新/新建。
 * 纯展示与受控回调，状态由 Workbench 持有（URL 同步与列表拉取都在上层）。
 */
export function WorkbenchToolbar({
  tab,
  onTabChange,
  keyword,
  onKeywordChange,
  refreshing,
  onRefresh,
  onAdd,
}: {
  tab: WorkbenchTab
  onTabChange: (tab: WorkbenchTab) => void
  keyword: string
  onKeywordChange: (value: string) => void
  refreshing: boolean
  onRefresh: () => void
  onAdd: () => void
}) {
  const { t } = useTranslation()
  return (
    /* 工具栏：Tab 左 + 搜索/新建 右（旧版排布，品牌由 Header 承载） */
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="border-b border-line">
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as WorkbenchTab)}>
          <TabsList variant="line">
            <TabsTrigger value="all" className="group">
              <Icon
                name="grid"
                className="size-4 group-data-[state=active]:fill-current group-data-[state=active]:text-primary"
              />
              {t('workbench.allSpaces')}
            </TabsTrigger>
            <TabsTrigger value="favorite" className="group">
              <Icon
                name="star"
                className="size-4 group-data-[state=active]:fill-current group-data-[state=active]:text-primary"
              />
              {t('workbench.favorites')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
        <SearchInput
          value={keyword}
          onChange={onKeywordChange}
          placeholder={t('workbench.searchPlaceholder')}
          className="w-full max-w-xs"
        />
        <Button
          variant="outline"
          size="icon"
          onClick={onRefresh}
          disabled={refreshing}
          title={t('workbench.refresh')}
          aria-label={t('workbench.refresh')}
        >
          {refreshing ? (
            <Icon name="loader" className="size-4 animate-spin" />
          ) : (
            <Icon name="refresh-cw" className="size-4" />
          )}
        </Button>
        <Button variant="default" onClick={onAdd}>
          <Icon name="plus" className="size-4" />
          {t('workbench.addNamespaceShort')}
        </Button>
      </div>
    </div>
  )
}
