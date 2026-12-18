import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import { toast } from '@/lib/toast'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { Textarea } from '@/components/ui/shadcn/textarea'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/shadcn/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/shadcn/tooltip'

/**
 * 空间描述（对齐旧版 ItemCard 做法）：点击 Popover，内含 TextArea(rows=5) + 提交按钮的表单。
 * - 有描述：单行省略 + 悬浮卡片看全文；悬浮显示铅笔图标可再编辑。
 * - 无描述且可编辑：悬浮显示「暂无描述，点击添加」，点击弹出编辑表单。
 * - 无描述且不可编辑：「未知」占位。
 * 描述编辑入口放在卡片上，而非底部管理弹窗。
 */
export function NamespaceDescription({
  text,
  namespaceId,
  canEdit,
  onChanged,
}: {
  text: string
  namespaceId: number
  canEdit: boolean
  onChanged: (nsId: number) => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [truncated, setTruncated] = useState(false)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(text)
  const [saving, setSaving] = useState(false)

  // 依赖只留 text：text 变化重建 + ResizeObserver 兜住尺寸变化。
  // truncated 放依赖会让它每次翻转都重建 observer（反模式，无谓开销）
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => setTruncated(el.scrollWidth > el.clientWidth)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text])

  const saveDesc = async () => {
    if (saving) return
    setSaving(true)
    try {
      const { error } = await api.POST(API.namespacesUpdateDesc, {
        params: { path: { id: namespaceId } },
        body: { id: namespaceId, desc: draft.trim() },
      })
      if (error) throw new Error(error.message ?? String(error))
      toast.success(t('workbench.descSaved'))
      setOpen(false)
      onChanged(namespaceId)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const openEditor = (o: boolean) => {
    setOpen(o)
    if (o) setDraft(text)
  }

  const editor = (
    <PopoverContent side="top" className="w-[min(300px,80vw)] p-2">
      <div className="mb-1 px-1 text-[12px] font-medium">{t('workbench.descLabel')}</div>
      <Textarea
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={5}
        placeholder={t('workbench.descPlaceholder')}
        className="text-[12px]"
      />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="outline" disabled={saving} onClick={saveDesc}>
          {saving && <Icon name="loader" className="size-3.5 animate-spin" />}
          {t('common.save')}
        </Button>
      </div>
    </PopoverContent>
  )

  // 无描述
  if (!text) {
    if (!canEdit) {
      return <div className="text-[12px] text-faint">{t('common.unknown')}</div>
    }
    return (
      // modal：编辑表单打开时外点只关闭，不误触下方项目行
      <Popover modal open={open} onOpenChange={openEditor}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1 rounded text-[12px] text-faint opacity-0 transition-opacity group-hover/top:opacity-100 hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 pointer-coarse:opacity-100"
          >
            <Icon name="plus" className="text-[12px]" />
            {t('workbench.addDescription')}
          </button>
        </PopoverTrigger>
        {editor}
      </Popover>
    )
  }

  // 有描述：省略 + 悬浮全文 + 铅笔编辑
  return (
    <div className="flex items-center gap-1">
      <TooltipProvider delayDuration={100}>
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              ref={ref}
              tabIndex={0}
              className="min-w-0 flex-1 truncate rounded text-[12px] text-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {text}
            </div>
          </TooltipTrigger>
          {truncated && (
            <TooltipContent
              side="top"
              className="max-w-[min(380px,80vw)] whitespace-pre-line break-words text-[12px] leading-relaxed"
            >
              {text}
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
      {canEdit && (
        <Popover modal open={open} onOpenChange={openEditor}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t('common.edit')}
              className="flex shrink-0 items-center rounded p-0.5 text-faint opacity-0 transition-opacity hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 group-hover:opacity-100 pointer-coarse:opacity-100"
            >
              <Icon name="pencil" className="size-3" />
            </button>
          </PopoverTrigger>
          {editor}
        </Popover>
      )}
    </div>
  )
}
