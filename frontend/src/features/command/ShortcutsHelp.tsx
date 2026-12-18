import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'
import { COMMAND_PALETTE_Z } from '@/lib/zIndex'
import { Kbd } from '@/components/ui/Kbd'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog'

/** 快捷键浮层（`?` 打开）：集中展示全站快捷键，补齐主题热键等原本藏在菜单里的可发现性。 */
export function ShortcutsHelp({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const mod = isMac ? '⌘' : 'Ctrl'
  const rows: { id: string; keys: string[]; label: string }[] = [
    { id: 'palette', keys: [mod, 'K'], label: t('shortcuts.palette') },
    { id: 'pageSearch', keys: ['/'], label: t('shortcuts.pageSearch') },
    { id: 'help', keys: ['?'], label: t('shortcuts.help') },
    {
      id: 'theme',
      keys: [mod, 'Shift', ','],
      label: t('shortcuts.theme'),
    },
    { id: 'pager', keys: [mod, '← / →'], label: t('shortcuts.pager') },
    { id: 'esc', keys: ['Esc'], label: t('shortcuts.close') },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 与命令面板同层：从 ⌘K 面板进入时，需盖过下方已打开的可拖拽弹窗（51+） */}
      <DialogContent raiseOverlay style={{ zIndex: COMMAND_PALETTE_Z }} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
        </DialogHeader>
        <ul className="flex flex-col gap-1">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-4 rounded-md px-2 py-1.5 text-[13px]"
            >
              <span className="text-ink">{row.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {row.keys.map((k, i) => (
                  <span key={i} className="flex items-center gap-1">
                    {i > 0 ? <span className="text-[10px] text-faint">+</span> : null}
                    <Kbd>{k}</Kbd>
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
