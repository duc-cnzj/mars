import { useEffect, useRef, useState, type MouseEventHandler } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { nextZIndex } from '@/lib/zIndex'
import { cn } from '@/lib/utils'

/**
 * 单行截断文本：超出容器宽度时悬停显示全文（shadcn Tooltip——原生 title 有延迟且无样式，用户感知不到）。
 *
 * 恒走 Tooltip 分支、open 受控（truncated && hover，onOpenChange 置空）：不按 truncated 在裸文本 ↔
 * Tooltip 之间切换 DOM，也不把 onOpenChange 接真实 setState（Radix 受控开合逻辑会和鼠标事件互斗，
 * 悬停一开就关）——对齐 ProjectRow / Elements FieldLabel 的既有模式。
 *
 * 截断判定 scrollWidth > clientWidth（+1px 缓冲防亚像素抖动），ResizeObserver 跟随容器/文字变化重算；
 * ref 必须挂在真正发生 truncate 的 span 上——量在别处恒不溢出、永远判成「没省略」。
 */
export function TruncatedText({
  text,
  className,
  onDoubleClick,
  tipZ,
  full,
  alwaysTip = false,
  mono = false,
}: {
  text: string
  className?: string
  /** 双击事件透传（如双击整选+复制）；tooltip 截断逻辑不受影响 */
  onDoubleClick?: MouseEventHandler<HTMLSpanElement>
  /** 弹窗内使用时的 tooltip 层级（需高于所在弹窗 z-index）；
   *  `'auto'` 用于可拖拽弹窗（z 动态变化）内：悬停真正要展示时取下一个全局 z 置顶 */
  tipZ?: number | 'auto'
  /** 悬浮全文（缺省同 text）：如提交列只显示短 SHA、悬浮展示完整 SHA */
  full?: string
  /** 不判断是否溢出，悬停即展示全文（固定列宽表格单元格用） */
  alwaysTip?: boolean
  /** 展示文本与悬浮内容同时使用等宽字体 */
  mono?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [truncated, setTruncated] = useState(false)
  const [hover, setHover] = useState(false)
  const [autoZ, setAutoZ] = useState(50)
  const resolvedTipZ = tipZ === 'auto' ? autoZ : tipZ
  const willShowTip = alwaysTip || truncated

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setTruncated(el.scrollWidth > el.clientWidth + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text])

  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip open={willShowTip && hover} onOpenChange={() => {}}>
        <TooltipTrigger asChild>
          <span
            ref={ref}
            onMouseEnter={() => {
              // 仅真正会展示 tooltip 时才抬层级（未截断不浪费全局 zCounter）
              if (tipZ === 'auto' && willShowTip) setAutoZ(nextZIndex())
              setHover(true)
            }}
            onMouseLeave={() => setHover(false)}
            onDoubleClick={onDoubleClick}
            className={cn('truncate', mono && 'font-mono', className)}
          >
            {text}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          style={resolvedTipZ === undefined ? undefined : { zIndex: resolvedTipZ }}
          className={cn('max-w-[min(320px,80vw)] break-words', mono && 'font-mono')}
        >
          {full ?? text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
