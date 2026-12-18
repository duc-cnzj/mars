import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/Icons'
import { Button } from '@/components/ui/shadcn/button'
import { AIBindingBar } from './AIBindingBar'
import type { AIBinding } from './AIContext'
import type { ChatPendingConfirm } from './aiChatApi'
import { isCaretOnFirstLine, type MentionQuery, type SlashCommand } from './aiChatHelpers'
import { AIChatCommandHints } from './AIChatCommandHints'
import { AIChatMentionMenu, type MentionOption } from './AIChatMentionMenu'

/**
 * 输入区：绑定条 + 命令提示 + `@` 提及菜单 + textarea（含历史回溯/快捷键）+ 工具栏。
 * 受控组件，全部状态与 SSE 交互由 AIChatLauncher 持有；本组件只负责渲染与输入事件转发。
 */
export function AIChatComposer({
  bindings,
  onBindingsChange,
  streaming,
  pending,
  commandMatches,
  activeCommandIndex,
  onCommandHover,
  onExecuteCommand,
  mention,
  mentionMatches,
  activeMentionIndex,
  boundKeys,
  bindingLoading,
  bindingFailed,
  onMentionHover,
  onPickMention,
  textareaRef,
  draft,
  onDraftChange,
  syncMention,
  mentionDismissedRef,
  onDismissMention,
  inputHistoryRef,
  historyCursorRef,
  stashedDraftRef,
  caretToEndRef,
  clearMention,
  submitInput,
  openMentionPicker,
  autoApprove,
  onToggleAutoApprove,
  stop,
}: {
  bindings: AIBinding[]
  onBindingsChange: (next: AIBinding[]) => void
  streaming: boolean
  pending: ChatPendingConfirm | null
  commandMatches: SlashCommand[]
  activeCommandIndex: number
  onCommandHover: Dispatch<SetStateAction<number>>
  onExecuteCommand: (name: SlashCommand) => void
  mention: MentionQuery | null
  mentionMatches: MentionOption[]
  activeMentionIndex: number
  boundKeys: Set<string>
  bindingLoading: boolean
  bindingFailed: boolean
  onMentionHover: Dispatch<SetStateAction<number>>
  onPickMention: (value: string) => void
  textareaRef: RefObject<HTMLTextAreaElement>
  draft: string
  onDraftChange: (value: string) => void
  syncMention: (value: string, caret: number) => void
  mentionDismissedRef: MutableRefObject<number | null>
  onDismissMention: () => void
  inputHistoryRef: MutableRefObject<string[]>
  historyCursorRef: MutableRefObject<number>
  stashedDraftRef: MutableRefObject<string>
  caretToEndRef: MutableRefObject<boolean>
  clearMention: () => void
  submitInput: () => void
  openMentionPicker: () => void
  autoApprove: boolean
  onToggleAutoApprove: (enabled: boolean) => void
  stop: () => void
}) {
  const { t } = useTranslation()
  return (
<div className="border-t border-line px-4 py-3">
  {/* 一体化输入壳：textarea 无边框，聚焦态由外层 ring 表达；工具条常驻在输入区底部。 */}
  <div className="rounded-xl border border-line bg-surface shadow-sm transition-[border-color,box-shadow] focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
    {/* 绑定 chips：输入区内唯一来源。@ 与下拉选择器都只是添加入口，顶部不再重复展示。 */}
    <div className="border-b border-line px-2 py-1.5">
      <AIBindingBar
        bindings={bindings}
        onChange={onBindingsChange}
        disabled={streaming || pending !== null}
      />
    </div>
    {/* 输入 `/` 时的命令提示：↑/↓ 选择、Enter 执行、点击等同选中执行。 */}
    {commandMatches.length > 0 && (
      <AIChatCommandHints
        matches={commandMatches}
        activeIndex={activeCommandIndex}
        onHover={onCommandHover}
        onExecute={onExecuteCommand}
      />
    )}
    {/* 输入 `@` 时的绑定提及：↑/↓ 选择、Enter/Tab 确认、Esc 收起，点击等同选中。 */}
    {mention && (
      <AIChatMentionMenu
        matches={mentionMatches}
        activeIndex={activeMentionIndex}
        boundKeys={boundKeys}
        loading={bindingLoading}
        failed={bindingFailed}
        onHover={onMentionHover}
        onPick={onPickMention}
      />
    )}
    <textarea
      ref={textareaRef}
      value={draft}
      onChange={(e) => {
        const { value } = e.target
        // 手动改字即退出历史回溯：否则旧游标仍生效，后续 ↑/↓ 会按旧位置跳转，
        // 并用旧暂存草稿覆盖刚编辑的内容（编辑被静默丢失）
        historyCursorRef.current = -1
        stashedDraftRef.current = ''
        onDraftChange(value)
        // selectionStart 在某些合成事件里缺失：回退到末尾，仍能正确解析光标前的 @。
        const caret =
          typeof e.target.selectionStart === 'number'
            ? e.target.selectionStart
            : value.length
        syncMention(value, caret)
      }}
      // 光标移动（←/→/Home/End 或鼠标点击）不触发 onChange，但会把光标移出/移入
      // `@关键词` 范围——重解析一次，保证菜单状态与光标一致，避免停在过期的提及上。
      onKeyUp={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        const el = e.currentTarget
        syncMention(el.value, el.selectionStart ?? el.value.length)
      }}
      onClick={(e) => {
        const el = e.currentTarget
        syncMention(el.value, el.selectionStart ?? el.value.length)
      }}
      onKeyDown={(e) => {
        // 输入法组合态下方向键用于选词，不接管任何导航。
        if (e.nativeEvent.isComposing) return
        // 提及菜单展开时优先接管导航/确认，避免 Enter 把半截 `@关键词` 发给模型。
        if (mention) {
          if (e.key === 'Escape') {
            e.preventDefault()
            // Esc 收起后同一个 @ 不再弹回，换新的 @ 才恢复。
            mentionDismissedRef.current = mention.start
            onDismissMention()
            return
          }
          if (mentionMatches.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            const delta = e.key === 'ArrowDown' ? 1 : -1
            onMentionHover((index) =>
              Math.min(Math.max(index + delta, 0), mentionMatches.length - 1),
            )
            return
          }
          if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
            e.preventDefault()
            // 无匹配时也吞掉 Enter/Tab：保持 @ 编辑态，避免把半截 `@关键词` 当问题发出
            if (mentionMatches.length === 0) return
            const target = mentionMatches[activeMentionIndex]
            if (target) onPickMention(target.value)
            return
          }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          submitInput()
          return
        }
        // 命令提示展开时 ↑/↓ 移动高亮，优先于历史回溯。
        if (commandMatches.length > 0 && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault()
          const delta = e.key === 'ArrowDown' ? 1 : -1
          onCommandHover((index) =>
            Math.min(Math.max(index + delta, 0), commandMatches.length - 1),
          )
          return
        }
        if (e.key === 'ArrowUp') {
          const history = inputHistoryRef.current
          if (history.length === 0) return
          const cursor = historyCursorRef.current
          if (cursor < 0) {
            // 未在浏览历史时，仅当光标停在首行才接管 ↑，多行编辑仍可正常移动光标。
            const el = textareaRef.current
            if (el && !isCaretOnFirstLine(el)) return
            stashedDraftRef.current = draft
            historyCursorRef.current = history.length - 1
            e.preventDefault()
            caretToEndRef.current = true
            // 回溯是程序化改写草稿：收起可能残留的 `@` 菜单（如「无匹配」态下 ↓/↑）。
            clearMention()
            onDraftChange(history[history.length - 1])
            return
          }
          if (cursor === 0) return
          historyCursorRef.current = cursor - 1
          e.preventDefault()
          caretToEndRef.current = true
          clearMention()
          onDraftChange(history[cursor - 1])
          return
        }
        if (e.key === 'ArrowDown' && historyCursorRef.current >= 0) {
          const history = inputHistoryRef.current
          const cursor = historyCursorRef.current
          e.preventDefault()
          if (cursor < history.length - 1) {
            historyCursorRef.current = cursor + 1
            caretToEndRef.current = true
            clearMention()
            onDraftChange(history[cursor + 1])
            return
          }
          // 越过最新一条：恢复浏览前暂存的草稿，回到正常编辑态。
          historyCursorRef.current = -1
          caretToEndRef.current = true
          clearMention()
          onDraftChange(stashedDraftRef.current)
        }
      }}
      disabled={pending !== null}
      rows={2}
      placeholder={
        pending ? t('ai.chat.confirmPlaceholder') : t('ai.chat.placeholder')
      }
      className="block max-h-40 min-h-[3.5rem] w-full resize-none bg-transparent px-3.5 py-2.5 text-[13px] leading-relaxed text-ink outline-none placeholder:text-faint disabled:opacity-60"
    />
    <div className="flex items-center justify-between gap-3 px-2.5 pb-2">
      <div className="flex items-center gap-3">
        {/* `@` 绑定入口：与键盘输入 @ 走同一状态机，选中后 chip 出现在上方绑定行。 */}
        <button
          type="button"
          onClick={openMentionPicker}
          disabled={streaming || pending !== null}
          title={t('ai.chat.mentionAddHint')}
          className="rounded px-1 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60"
        >
          @ {t('ai.chat.mentionAdd')}
        </button>
        {/* 免确认开关与发送按钮同一行：高风险选项紧贴执行入口，勾选后立即生效；
            开关状态按用户持久化到 localStorage，刷新后保持。 */}
        <label
          className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-mute"
          title={t('ai.chat.autoApproveHint')}
        >
          <input
            type="checkbox"
            checked={autoApprove}
            onChange={(e) => onToggleAutoApprove(e.target.checked)}
            className="size-3.5 cursor-pointer accent-destructive"
          />
          <span className={autoApprove ? 'font-medium text-destructive' : ''}>
            {t('ai.chat.autoApprove')}
          </span>
        </label>
      </div>
      {streaming ? (
        <Button size="sm" variant="outline" className="h-7 px-2.5 text-[12px]" onClick={stop}>
          <Icon name="pause" />
          {t('ai.chat.stop')}
        </Button>
      ) : (
        <Button
          size="sm"
          className="h-7 px-3 text-[12px]"
          onClick={submitInput}
          disabled={!draft.trim() || pending !== null}
        >
          {t('ai.chat.send')}
        </Button>
      )}
    </div>
  </div>
  {autoApprove ? (
    <p className="mt-1.5 flex items-start gap-1 text-[11px] text-destructive">
      <Icon name="warning-fill" className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{t('ai.chat.autoApproveActive')}</span>
    </p>
  ) : (
    <p className="mt-1.5 text-[11px] text-faint">{t('ai.chat.inputHint')}</p>
  )}
</div>
  )
}
