import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, rectSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cn } from '@/lib/utils'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { NamespaceCard } from './NamespaceCard'
import type { NamespaceModel, ProjectModel } from './namespaceCardUtils'
import { LIST_ENTER_STAGGER_MS, PAGE_SIZE } from './workbenchLayout'

// 拖拽性能：NamespaceCard 是重组件（弹窗/工具提示/项目行），memo 后拖拽过程的
// 反复渲染只落在外层 dnd-kit 节点上，卡片本体引用不变则跳过重渲染。
const MemoizedNamespaceCard = memo(NamespaceCard)

/**
 * 工作台卡片网格：普通网格（带错峰入场动画）或关注 Tab 的拖拽排序网格。
 * 只负责渲染，排序数据与拖拽回调由 Workbench 提供。
 */
export function WorkbenchGrid({
  items,
  sortable,
  replayKey,
  reloadingNsIds,
  onDragEnd,
  onToggleFavorite,
  onOpenProject,
  onDeleted,
  onChanged,
}: {
  items: NamespaceModel[]
  sortable: boolean
  replayKey: number
  reloadingNsIds: number[] | null
  onDragEnd: (event: DragEndEvent) => void
  onToggleFavorite: (ns: NamespaceModel) => void
  onOpenProject: (p: ProjectModel) => void
  onDeleted: (nsId: number) => void
  onChanged: (nsId: number) => void
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  )

  if (sortable) {
    // 关注 Tab 无搜索/筛选/排序：分页列表包进 DndContext 支持拖拽重排（相对移动契约，见 handleDragEnd）
    return (
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext
          items={items.map((ns) => String(ns.id))}
          strategy={rectSortingStrategy}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((ns, index) => (
              <SortableNamespaceCard
                key={ns.id}
                id={String(ns.id)}
                index={index}
                replayKey={replayKey}
                ns={ns}
                loading={reloadingNsIds?.includes(ns.id) ?? false}
                onToggleFavorite={onToggleFavorite}
                onOpenProject={onOpenProject}
                onDeleted={onDeleted}
                onChanged={onChanged}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {items.map((ns, index) => (
        <ListEnter
          key={ns.id}
          delay={(index % PAGE_SIZE) * LIST_ENTER_STAGGER_MS}
          replayKey={replayKey}
        >
          <MemoizedNamespaceCard
            ns={ns}
            loading={reloadingNsIds?.includes(ns.id) ?? false}
            onToggleFavorite={onToggleFavorite}
            onOpenProject={onOpenProject}
            // 删除命名空间 → 关闭该空间下已打开的详情弹窗（原卡片卸载自带的行为，提升后显式接管）
            onDeleted={onDeleted}
            onChanged={onChanged}
          />
        </ListEnter>
      ))}
    </div>
  )
}

/**
 * 列表项进入动画容器：挂载时播 animate-list-in（淡入上浮 + delay 错峰），播完即摘掉类——
 * fill-mode:both 会让动画"永久存活"，浏览器每帧都重算整页卡片的样式/布局（拖拽时的
 * StyleAndLayout 风暴）。replayKey 变化（主页手动刷新完成）时把已摘的类回加，浏览器重启
 * 动画；不重挂卡片子树，NamespaceCard 内部展开等状态原样保留。
 */
function ListEnter({
  delay,
  replayKey,
  className,
  style,
  children,
}: {
  delay: number
  replayKey: number
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  const [entered, setEntered] = useState(false)
  // 仅当 replayKey 变化且动画已播完（entered=true、类已摘）时回加类触发重启。
  // 省略 entered 依赖是有意的：放进依赖会在 onAnimationEnd 置 true 后立刻回加类 → 无限重播。
  useEffect(() => {
    if (entered) setEntered(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayKey])
  return (
    <div
      className={cn(className, !entered && 'animate-list-in')}
      style={{ animationDelay: `${delay}ms`, ...style }}
      onAnimationEnd={() => setEntered(true)}
    >
      {children}
    </div>
  )
}

/**
 * 可拖拽排序的关注卡片（仅关注 Tab 无搜索时启用）：useSortable 包一层 NamespaceCard，
 * 顶部图标簇左端注入拖拽手柄。拖拽中整卡轻微抬升（z + 半透明），其余样式透传。
 */
function SortableNamespaceCard({
  id,
  index,
  replayKey,
  ns,
  loading,
  onToggleFavorite,
  onOpenProject,
  onDeleted,
  onChanged,
}: {
  id: string
  index: number
  replayKey: number
  ns: NamespaceModel
  loading: boolean
  onToggleFavorite: (ns: NamespaceModel) => void
  onOpenProject: (p: ProjectModel) => void
  onDeleted: (nsId: number) => void
  onChanged: (nsId: number) => void
}) {
  const { t } = useTranslation()
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    // 让位动画 200ms→150ms：拖拽过程中列表跟手更紧，降低“橡皮筋”滞后感
    transition: { duration: 150, easing: 'ease' },
  })

  // 手柄引用稳定（dnd-kit 的 useNodeRef 用 useCallback 包了），useMemo 后拖拽过程
  // 该节点引用不变 → 下游 memo(NamespaceCard) 能跳过重渲染，拖拽只动外层廉价节点。
  // 悬停显示：默认 opacity-0 只隐不缩，保留 24px 占位 → 悬停时关注星不跳位；
  // 卡片根节点带无名 group，group-hover 即「鼠标移入整卡」（同 NamespaceCard 描述铅笔的写法）。
  // focus-visible 兜键盘可达；pointer-coarse 兜触屏——触屏无 hover，不常显手柄就没法拖。
  const dragHandle = useMemo(
    () => (
      <Button
        variant="ghost"
        size="icon-xs"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t('workbench.dragSort')}
        title={t('workbench.dragSort')}
        className="cursor-grab text-faint opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 hover:text-primary active:cursor-grabbing"
      >
        <Icon name="grip-vertical" className="size-4" />
      </Button>
    ),
    [t, attributes, listeners, setActivatorNodeRef],
  )

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn('will-change-transform', isDragging && 'relative z-10')}
    >
      <ListEnter
        delay={(index % PAGE_SIZE) * LIST_ENTER_STAGGER_MS}
        replayKey={replayKey}
        className={cn(
          'h-full',
          // 拖拽高亮用细 ring（2px 无模糊，GPU 合成便宜）；不要大 blur 阴影——每帧重绘是真机卡顿源
          isDragging && 'rounded-xl ring-2 ring-primary/50',
        )}
        style={{
          // 拖拽抬起：scale 是独立 CSS 属性，不与 dnd-kit 的 inline transform 冲突
          scale: isDragging ? '1.03' : undefined,
        }}
      >
        <MemoizedNamespaceCard
          ns={ns}
          loading={loading}
          onToggleFavorite={onToggleFavorite}
          onOpenProject={onOpenProject}
          onDeleted={onDeleted}
          onChanged={onChanged}
          dragHandle={dragHandle}
        />
      </ListEnter>
    </div>
  )
}
