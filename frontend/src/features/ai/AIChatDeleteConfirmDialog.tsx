import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog'
import { Button } from '@/components/ui/shadcn/button'

/**
 * 会话删除二次确认框：删除即从本地存储移除，不可恢复。
 * 纯展示组件，zIndex 由上层按打开时机计算，保证盖过可拖拽宿主弹窗。
 */
export function AIChatDeleteConfirmDialog({
  open,
  zIndex,
  sessionTitle,
  onClose,
  onConfirm,
}: {
  open: boolean
  zIndex: number
  sessionTitle: string
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent zIndex={zIndex}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('ai.chat.deleteSessionConfirm', { title: sessionTitle })}
          </AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <Button variant="destructive" onClick={onConfirm}>
            {t('ai.chat.deleteSession')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
