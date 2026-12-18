import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/schema'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import { useAuth } from '@/features/auth/AuthProvider'
import { Icon, type IconName } from '@/components/Icons'
import { Input } from '@/components/ui/shadcn/input'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/shadcn/dialog'
import { THEME_NAME_KEY } from '@/components/ui/ThemeSwitcher'
import { themes, type ThemeId } from '@/themes'
import { setLocale, type Locale } from '@/i18n'
import { ADMIN_NAV } from '@/layout/adminNav'
import { COMMAND_PALETTE_Z } from '@/lib/zIndex'
import { parseMention } from '@/features/ai/aiChatHelpers'
import type { AIBinding } from '@/features/ai/AIContext'

type NamespaceModel = components['schemas']['types.NamespaceModel']
type ProjectModel = components['schemas']['types.ProjectModel']

/** 可被 @ 提及的空间/项目目标：key 为 `空间` 或 `空间/项目`，与 AI 绑定语义一致。 */
interface MentionTarget {
  key: string
  kind: 'namespace' | 'project'
  binding: AIBinding
  namespaceName: string
  project?: ProjectModel
}

/** 解析输入里首个可命中的 `@空间` / `@空间/项目` 提及：移除该 token 后剩余文本作为提问内容；
 *  未命中的 @token 原样保留，避免信息丢失。前缀判定与 AI 对话的 parseMention 保持一致：
 *  只排除邮箱本地部分字符紧贴的 @，中文等非邮箱字符紧邻的 @ 同样可命中。 */
function parseMentionTarget(
  raw: string,
  targets: Map<string, MentionTarget>,
): { text: string; target: MentionTarget | null } {
  for (const match of raw.matchAll(/(^|[^A-Za-z0-9._%+-])@([^\s]+)/g)) {
    const hit = targets.get(match[2])
    if (!hit) continue
    const start = match.index ?? 0
    const text = `${raw.slice(0, start)}${match[1]}${raw.slice(start + match[0].length)}`
    return { text: text.replace(/\s+/g, ' ').trim(), target: hit }
  }
  return { text: raw.replace(/\s+/g, ' ').trim(), target: null }
}

/** 命令面板条目：label 为展示文案，run 在弹层关闭后执行。 */
interface PaletteItem {
  id: string
  icon: IconName
  label: string
  hint?: string
  /** 额外检索关键词（如后台项的「后台/admin」）：不展示，只参与过滤 */
  keywords?: string
  run: () => void
}

interface PaletteGroup {
  key: string
  title: string
  items: PaletteItem[]
}

/** 拉取当前用户可见的全部空间（含项目），供面板做客户端过滤。
 *  分页循环与工作台恢复弹窗的扫描口径一致；服务端 page_size 按 100 一页收敛请求数。 */
async function fetchAllNamespaces(): Promise<NamespaceModel[]> {
  const pageSize = 100
  const all: NamespaceModel[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await api.GET(API.namespaces, {
      params: { query: { page, pageSize } },
    })
    if (error) throw new Error(error.message ?? String(error))
    if (!data) break
    all.push(...data.items)
    if (all.length >= data.count || data.items.length < pageSize) break
  }
  return all
}

/**
 * 判定输入是否像自然语言提问：含空白（多词/英文句子）、句读标点、
 * 或中文长句（≥6 字）时优先交给 AI；「工作台」「后台」这类短关键词仍先匹配本地命令。
 */
function looksLikeNaturalLanguage(raw: string): boolean {
  const q = raw.trim()
  if (!q) return false
  if (/\s/.test(q)) return true
  if (/[?？!！。，,；;]/.test(q)) return true
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(q)
  return hasCjk ? q.length >= 6 : q.length >= 24
}

/**
 * 全局命令面板（⌘K / Ctrl K）：跨页跳转、搜索空间/项目、打开 AI、切换主题/语言、查看快捷键。
 * 打开时懒拉一次全量空间数据（含项目）做本地过滤；请求失败只影响搜索区，静态命令仍可用。
 * 输入非空且 AI 可用时，列表末尾（自然语言提问时置顶）提供「向 AI 提问」兜底项，
 * 本地命令无命中时仍可直接 Enter 把问题发给 AI 助手。
 */
export function CommandPalette({
  open,
  onOpenChange,
  onOpenAI,
  aiEnabled,
  theme,
  onSelectTheme,
  onOpenShortcuts,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** prompt 非空时打开 AI 助手并自动以该问题发送；binding 非空时同时设定默认关注范围 */
  onOpenAI: (prompt?: string, binding?: AIBinding) => void
  aiEnabled: boolean
  theme: ThemeId
  onSelectTheme: (theme: ThemeId) => void
  onOpenShortcuts: () => void
}) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [query, setQuery] = useState('')
  /** 输入框光标位置：`@` 提及解析需读取光标前文本，而非整串末尾。 */
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [namespaces, setNamespaces] = useState<NamespaceModel[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** 选中 @ 提及后待恢复的 DOM 光标位置：受控值写回输入框后再同步选区。 */
  const pendingCaretRef = useRef<number | null>(null)

  const locale: Locale = i18n.language?.startsWith('en') ? 'en' : 'zh-CN'
  const isAdmin = user?.roles.includes('mars_admin') ?? false
  const isSuper = user?.isSuperAdmin ?? false

  // 每次打开重置筛选词并拉取最新空间/项目数据
  useEffect(() => {
    if (!open) return
    setQuery('')
    setCaret(0)
    pendingCaretRef.current = null
    let cancelled = false
    setLoading(true)
    setLoadError(false)
    void fetchAllNamespaces()
      .then((all) => {
        if (!cancelled) setNamespaces(all)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  // 筛选词/光标或开合变化时回到首项
  useEffect(() => {
    setActive(0)
  }, [query, caret, open])

  // 选中 @ 提及后查询词被程序改写，浏览器会把光标丢到末尾；在 DOM 更新后恢复到最后一次插入位置，
  // 否则在句子中间插入提及后继续输入会跑到末尾（而不是紧跟提及继续写）。
  useEffect(() => {
    if (pendingCaretRef.current === null) return
    const pos = pendingCaretRef.current
    pendingCaretRef.current = null
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(pos, pos)
  }, [query, caret])

  const finish = (fn: () => void) => {
    onOpenChange(false)
    fn()
  }
  const go = (to: string) => finish(() => navigate(to))

  const navItems: PaletteItem[] = [
    { id: 'nav-workbench', icon: 'grid', label: t('nav.workbench'), run: () => go('/') },
    { id: 'nav-events', icon: 'pulse', label: t('nav.events'), run: () => go('/events') },
    { id: 'nav-tokens', icon: 'key', label: t('nav.token'), run: () => go('/tokens') },
  ]
  // 管理后台项单列一组并带路径提示（前台 /events、/tokens 与后台 /admin/events、/admin/tokens 同名）；
  // 管理员（mars_admin）才可见，超管专属项仅内置超管可见，普通用户完全看不到后台页面。
  const adminNavItems: PaletteItem[] = isAdmin
    ? ADMIN_NAV.filter((it) => !it.superOnly || isSuper).map((it) => ({
        id: `nav-admin${it.to}`,
        icon: it.icon,
        label: t(it.labelKey),
        hint: it.to,
        keywords: `${t('command.groupAdmin')} 后台 admin`,
        run: () => go(it.to),
      }))
    : []

  const actionItems: PaletteItem[] = []
  if (aiEnabled) {
    actionItems.push({
      id: 'action-ai',
      icon: 'rocket',
      label: t('command.openAI'),
      run: () => finish(onOpenAI),
    })
  }
  for (const th of themes) {
    actionItems.push({
      id: `theme-${th.id}`,
      icon: 'sun',
      label: t('command.switchTheme', { name: t(THEME_NAME_KEY[th.id]) }),
      hint: th.id === theme ? t('command.current') : undefined,
      run: () => finish(() => onSelectTheme(th.id)),
    })
  }
  const nextLocale: Locale = locale === 'zh-CN' ? 'en' : 'zh-CN'
  actionItems.push({
    id: 'action-locale',
    icon: 'book',
    label: t('command.switchLocale', {
      name: nextLocale === 'en' ? 'English' : t('locale.zh'),
    }),
    run: () => finish(() => setLocale(nextLocale)),
  })
  actionItems.push({
    id: 'action-shortcuts',
    icon: 'question',
    label: t('shortcuts.open'),
    run: () => finish(onOpenShortcuts),
  })

  const rawQuery = query.trim()
  // 正在输入的尾部 @ 提及（沿用 AI 对话的解析规则：只认光标前无空白的 @token）
  const activeMention = parseMention(query, caret)
  // 空间/项目提及键表：`空间` 绑定整空间，`空间/项目` 绑定单项目，与 AI 绑定口径一致
  const mentionTargets = useMemo(() => {
    const map = new Map<string, MentionTarget>()
    for (const ns of namespaces) {
      const namespaceName = ns.name ?? ''
      if (!namespaceName) continue
      map.set(namespaceName, {
        key: namespaceName,
        kind: 'namespace',
        binding: { namespace: namespaceName },
        namespaceName,
      })
      for (const project of ns.projects ?? []) {
        const projectName = project.name ?? ''
        if (!projectName) continue
        const key = `${namespaceName}/${projectName}`
        map.set(key, {
          key,
          kind: 'project',
          binding: { namespace: namespaceName, project: projectName },
          namespaceName,
          project,
        })
      }
    }
    return map
  }, [namespaces])
  // 非编辑态的已选中 @ 提及：首个命中项作为绑定/跳转目标，其余文本用于检索或 AI 提问
  const mentionParsed = activeMention ? null : parseMentionTarget(rawQuery, mentionTargets)
  const mentionTarget = mentionParsed?.target ?? null
  const searchText = mentionParsed ? mentionParsed.text : rawQuery
  const pureMention = mentionTarget !== null && searchText === ''
  const q = searchText.toLowerCase()
  // 提及编辑态：只展示候选空间/项目；纯已选提及态：只展示跳转目标，不铺全量导航
  const mentionCandidates: PaletteItem[] = []
  if (activeMention) {
    const mq = activeMention.query.toLowerCase()
    const pick = (key: string) => {
      // 光标可能停在 @token 中间：吞掉该 token 剩余非空白部分，保留后面的正文
      const tailLen = query.slice(caret).match(/^\S*/)?.[0].length ?? 0
      const before = query.slice(0, activeMention.start)
      const after = query.slice(caret + tailLen).replace(/^\s+/, '')
      const inserted = `@${key} `
      const nextCaret = before.length + inserted.length
      pendingCaretRef.current = nextCaret
      setQuery(`${before}${inserted}${after}`)
      setCaret(nextCaret)
    }
    for (const key of mentionTargets.keys()) {
      if (mq && !key.toLowerCase().includes(mq)) continue
      const target = mentionTargets.get(key) as MentionTarget
      mentionCandidates.push({
        id: `mention-${key}`,
        icon: target.kind === 'namespace' ? 'namespace' : 'project',
        label: `@${key}`,
        hint:
          target.kind === 'namespace'
            ? t('command.mentionSpace')
            : t('command.mentionProject'),
        run: () => pick(key),
      })
      if (mentionCandidates.length >= 12) break
    }
  }
  const matchesItem = (it: PaletteItem) =>
    it.label.toLowerCase().includes(q) || (it.keywords?.toLowerCase().includes(q) ?? false)
  const noLocalQuery = pureMention || (!activeMention && rawQuery !== '' && !q)
  const matchedNav = noLocalQuery ? [] : q ? navItems.filter(matchesItem) : navItems
  const matchedAdminNav = noLocalQuery
    ? []
    : q
      ? adminNavItems.filter(matchesItem)
      : adminNavItems
  const matchedActions = noLocalQuery ? [] : q ? actionItems.filter(matchesItem) : actionItems

  const nsMatches =
    !noLocalQuery && q
      ? namespaces.filter((ns) => (ns.name ?? '').toLowerCase().includes(q)).slice(0, 6)
      : []
  const projectMatches =
    !noLocalQuery && q
      ? namespaces
          .flatMap((ns) =>
            (ns.projects ?? []).map((project) => ({ project, namespaceName: ns.name ?? '' })),
          )
          .filter(({ project }) => (project.name ?? '').toLowerCase().includes(q))
          .slice(0, 10)
      : []

  const groups: PaletteGroup[] = []
  if (activeMention) {
    if (mentionCandidates.length > 0) {
      groups.push({
        key: 'mentions',
        title: t('command.groupMentions'),
        items: mentionCandidates,
      })
    }
  } else {
    if (pureMention && mentionTarget) {
      groups.push({
        key: 'mention-target',
        title: t('command.groupMentions'),
        items: [
          {
            id: `mention-target-${mentionTarget.key}`,
            icon: mentionTarget.kind === 'namespace' ? 'namespace' : 'project',
            label: `@${mentionTarget.key}`,
            hint:
              mentionTarget.kind === 'namespace'
                ? t('command.mentionSpace')
                : t('command.mentionProject'),
            run: () => {
              if (mentionTarget.kind === 'namespace') {
                finish(() =>
                  navigate('/', { state: { paletteNsSearch: mentionTarget.key } }),
                )
                return
              }
              finish(() =>
                navigate('/', {
                  state: {
                    paletteOpenProject: {
                      project: mentionTarget.project as ProjectModel,
                      namespaceName: mentionTarget.namespaceName,
                    },
                  },
                }),
              )
            },
          },
        ],
      })
    }
    if (q) {
      if (nsMatches.length > 0) {
        groups.push({
          key: 'namespaces',
          title: t('command.groupNamespaces'),
          items: nsMatches.map((ns) => ({
            id: `ns-${ns.id}`,
            icon: 'namespace',
            label: ns.name ?? '',
            hint: `#${ns.id}`,
            run: () =>
              finish(() =>
                navigate('/', { state: { paletteNsSearch: ns.name ?? '' } }),
              ),
          })),
        })
      }
      if (projectMatches.length > 0) {
        groups.push({
          key: 'projects',
          title: t('command.groupProjects'),
          items: projectMatches.map(({ project, namespaceName }) => ({
            id: `project-${project.id}`,
            icon: 'project',
            label: project.name ?? '',
            hint: namespaceName,
            run: () =>
              finish(() =>
                navigate('/', {
                  state: { paletteOpenProject: { project: project as ProjectModel, namespaceName } },
                }),
              ),
          })),
        })
      }
    }
    if (matchedNav.length > 0) {
      groups.push({ key: 'nav', title: t('command.groupNav'), items: matchedNav })
    }
    if (matchedAdminNav.length > 0) {
      groups.push({ key: 'admin', title: t('command.groupAdmin'), items: matchedAdminNav })
    }
    if (matchedActions.length > 0) {
      groups.push({ key: 'actions', title: t('command.groupActions'), items: matchedActions })
    }
  }
  // AI 兜底：非空查询且 AI 可用时，把原问题交给 AI 助手；自然语言提问/带 @ 绑定时置顶并默认选中，
  // 短关键词/命令检索仍以本地结果为首选，AI 项留在末尾作为兜底
  if (!activeMention && searchText && aiEnabled) {
    const promptText = mentionParsed?.text || searchText
    const binding = mentionTarget?.binding
    const aiItem: PaletteItem = {
      id: 'action-ai-fallback',
      icon: 'rocket',
      label: t('command.askAI', { query: promptText }),
      hint: 'AI',
      run: () => finish(() => onOpenAI(promptText, binding)),
    }
    const aiGroup: PaletteGroup = {
      key: 'ai-fallback',
      title: t('command.groupAI'),
      items: [aiItem],
    }
    if (looksLikeNaturalLanguage(promptText) || groups.length === 0 || binding) {
      groups.unshift(aiGroup)
    } else {
      groups.push(aiGroup)
    }
  }

  const flat = groups.flatMap((g) => g.items)
  const activeIndex = flat.length > 0 ? Math.min(active, flat.length - 1) : -1

  useEffect(() => {
    if (activeIndex < 0) return
    const el = listRef.current?.querySelector?.(
      `[data-palette-index="${activeIndex}"]`,
    ) as HTMLElement | null
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex])

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (flat.length > 0) setActive((activeIndex + 1) % flat.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (flat.length > 0) setActive((activeIndex - 1 + flat.length) % flat.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (activeIndex >= 0) flat[activeIndex]?.run()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // 命令面板固定最高层且遮罩随内容抬升：盖过打开中的可拖拽弹窗/主题菜单等所有浮层
        raiseOverlay
        style={{ zIndex: COMMAND_PALETTE_Z }}
        className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-2xl"
        aria-label={t('command.title')}
      >
        <DialogTitle className="sr-only">{t('command.title')}</DialogTitle>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Icon name="search" className="size-4 shrink-0 text-faint" />
          <Input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => {
              const { value } = e.target
              setQuery(value)
              setCaret(e.target.selectionStart ?? value.length)
            }}
            onKeyUp={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
              const el = e.currentTarget
              setCaret(el.selectionStart ?? el.value.length)
            }}
            onClick={(e) => {
              const el = e.currentTarget
              setCaret(el.selectionStart ?? el.value.length)
            }}
            onKeyDown={onInputKeyDown}
            placeholder={t('command.placeholder')}
            aria-label={t('command.placeholder')}
            className="h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
          <span className="shrink-0 font-mono text-[10px] text-faint">Esc</span>
        </div>

        <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-2">
          {groups.map((group) => {
            const offset = flat.indexOf(group.items[0])
            return (
              <div key={group.key} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[11px] font-medium text-faint">{group.title}</div>
                {group.items.map((item, i) => {
                  const idx = offset + i
                  const selected = idx === activeIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-palette-index={idx}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActive(idx)}
                      onClick={item.run}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors ${
                        selected ? 'bg-primary-soft text-primary' : 'text-ink hover:bg-raised'
                      }`}
                    >
                      <Icon name={item.icon} className="size-4 shrink-0 opacity-70" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint ? (
                        <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-faint">
                          {item.hint}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            )
          })}
          {groups.length === 0 && loading && (
            <div className="px-3 py-6 text-center text-[12px] text-faint">
              {t('command.loading')}
            </div>
          )}
          {groups.length === 0 && !loading && loadError && (
            <div className="px-3 py-6 text-center text-[12px] text-faint">
              {t('command.loadFailed')}
            </div>
          )}
          {groups.length === 0 && !loading && !loadError && (
            <div className="px-3 py-6 text-center text-[12px] text-faint">
              {t('command.empty')}
            </div>
          )}
        </div>

        <div className="border-t border-line px-4 py-2 text-[11px] text-faint">
          {t('command.footerHint')}
        </div>
      </DialogContent>
    </Dialog>
  )
}
