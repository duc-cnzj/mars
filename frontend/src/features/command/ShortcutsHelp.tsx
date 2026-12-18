import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'
import { COMMAND_PALETTE_Z } from '@/lib/zIndex'
import { Icon, type IconName } from '@/components/Icons'
import { Kbd } from '@/components/ui/Kbd'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog'

/** 快捷键条目：图标辅助扫读，keys 按顺序渲染为键帽 + 连接符 */
interface ShortcutRow {
  id: string
  icon: IconName
  keys: string[]
  label: string
}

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
  const rows: ShortcutRow[] = [
    { id: 'palette', icon: 'grid', keys: [mod, 'K'], label: t('shortcuts.palette') },
    { id: 'pageSearch', icon: 'search', keys: ['/'], label: t('shortcuts.pageSearch') },
    { id: 'help', icon: 'question', keys: ['?'], label: t('shortcuts.help') },
    {
      id: 'theme',
      icon: 'sun',
      keys: [mod, 'Shift', ','],
      label: t('shortcuts.theme'),
    },
    { id: 'pager', icon: 'expand', keys: [mod, '← / →'], label: t('shortcuts.pager') },
    { id: 'esc', icon: 'close', keys: ['Esc'], label: t('shortcuts.close') },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 与命令面板同层：从 ⌘K 面板进入时，需盖过下方已打开的可拖拽弹窗（51+） */}
      <DialogContent
        raiseOverlay
        style={{ zIndex: COMMAND_PALETTE_Z }}
        className="gap-0 overflow-hidden p-0 sm:max-w-[460px]"
      >
        <DialogHeader className="flex flex-row items-center gap-3 border-b border-line bg-surface px-5 py-4 pr-12 text-left">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
            <Icon name="keyboard" className="text-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[15px] leading-tight font-semibold text-ink">
              {t('shortcuts.title')}
            </DialogTitle>
            <p className="mt-1 text-[12px] leading-snug text-mute">{t('shortcuts.subtitle')}</p>
          </div>
        </DialogHeader>

        <div className="p-4">
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-4 px-3.5 py-3 text-[13px] transition-colors hover:bg-raised/60"
              >
                <span className="flex min-w-0 items-center gap-2.5 text-ink">
                  <Icon name={row.icon} className="size-4 shrink-0 text-faint" />
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {row.keys.map((k, i) => (
                    <span key={i} className="flex items-center gap-1">
                      {i > 0 ? <span className="font-mono text-[11px] text-faint">+</span> : null}
                      <Kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-line-strong/70 bg-raised px-2 font-mono text-[12px] font-semibold text-ink shadow-[0_1px_0_0_var(--border-strong)]">
                        {/* ⌘ 在 mono 字体里字号偏小，切系统无衬线并放大一号对齐其它键帽 */}
                        {k === '⌘' ? (
                          <span className="font-sans text-[15px] leading-none">⌘</span>
                        ) : (
                          k
                        )}
                      </Kbd>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}
