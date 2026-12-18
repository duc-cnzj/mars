import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { copyText } from '@/lib/copy'
import { toast } from '@/lib/toast'

/**
 * 复制按钮：点击复制文本，成功后图标短暂切换为对勾（1.5s 后复原）。
 * 复制失败保持原图标并 toast 报错（与全站其他复制入口一致，不静默吞失败）。
 */
export function CopyButton({ text, className = '' }: { text: string; className?: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const handleCopy = async () => {
    const ok = await copyText(text)
    if (!ok) {
      toast.error(t('common.copyFailed'))
      return
    }
    setCopied(true)
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  const label = copied ? t('common.copied') : t('common.copy')
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      onClick={handleCopy}
      aria-label={label}
      title={label}
      className={`shrink-0 text-faint hover:text-primary ${className}`}
    >
      <Icon name={copied ? 'check' : 'copy'} className="text-[11px]" />
    </Button>
  )
}
