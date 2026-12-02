import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from '@/lib/toast'
import type { components } from '@/api/schema'
import type { TKey } from '@/i18n/keys'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import { copyText } from '@/lib/copy'
import { nextZIndex } from '@/lib/zIndex'
import { formatDateTime } from '@/lib/format'
import { humanizeDateTime } from '@/lib/humanizeDateTime'
import { selectAllOnDoubleClick } from '@/lib/selection'
import { useOverlayZ } from '@/hooks/useOverlayZ'
import { Icon, type IconName } from '@/components/Icons'
import { EndpointUrl } from '@/components/EndpointUrl'
import { Tag } from '@/components/ui'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Textarea } from '@/components/ui/shadcn/textarea'
import { Switch } from '@/components/ui/shadcn/switch'
import { Avatar, AvatarFallback } from '@/components/ui/shadcn/avatar'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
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
import { useAuth } from '@/features/auth/AuthProvider'
import { MemberInput } from './MemberInput'
// 创建项目弹窗静态依赖 Elements→CodeEditor(CodeMirror 620KB)，懒加载后延迟到点「新建」才拉取
const CreateProjectModal = lazy(() =>
  import('../projects/CreateProjectModal').then((m) => ({ default: m.CreateProjectModal })),
)
import { ProjectRow } from '@/features/projects/ProjectRow'
import { DeployStatusIcon } from '@/features/projects/DeployStatusIcon'

type NamespaceModel = components['schemas']['types.NamespaceModel']
type ProjectModel = components['schemas']['types.ProjectModel']
type ServiceEndpointModel = components['schemas']['types.ServiceEndpoint']
type MemberModel = components['schemas']['types.MemberModel']

/**
 * 展示用成员列表：后端创建者只写 namespace.creator_email、不写入 members 表
 * （biz.Create 仅 SetCreatorEmail，无成员行插入），新命名空间 members 恒为空，
 * 导致卡片计数「0 成员」把创建者漏掉。这里把创建者合成进展示列表
 * （显式成员已含创建者时不叠加），计数/头像/成员弹窗三者一致。
 * 注意：管理弹窗的可编辑成员仍用原始 members——owner 归属走转让管理，不做 tag 删除入口。
 */
function displayMembers(ns: NamespaceModel): MemberModel[] {
  if (!ns.creatorEmail) return ns.members
  if (ns.members.some((m) => m.email === ns.creatorEmail)) return ns.members
  // 合成行 id 用 0（哨兵，与 NamespaceManager.memberDisplayList 一致）：真实 member id 自增从 1 起，不冲突
  return [{ id: 0, email: ns.creatorEmail }, ...ns.members]
}

/**
 * 命名空间卡片：名称/描述 + 成员头像 + 项目数 + 收藏星 + 管理/删除入口。
 * 收藏切换乐观更新失败回滚；删除需二次确认；管理弹窗（描述/私有/成员/转让）仅 owner 可见。
 */
/** i18n 取词最小签名：只要「字面量 key → 文案」这一面（TKey 约束编译期防悬空 key）。
 *  不用 i18next TFunction / ReturnType<useTranslation>：前者的泛型在本仓 strict 下实例化过深，
 *  后者把 useTranslation 的泛型重载原样带出，同样报 TS2589。 */
type TFn = (key: TKey) => string

/**
 * 双击整选 + 复制（卡片标题→空间名称、成员/管理员邮箱共用）：
 * 整选给到视觉反馈（浏览器默认按「词」断选，mars-demo 只选到半截），复制结果走 toast。
 * 提到模块层是因为空间信息弹窗（NamespaceInfoDialog）也要用同一交互。
 */
function makeDoubleClickCopy(t: TFn) {
  return (text: string, doneKey: TKey) => (e: MouseEvent<HTMLElement>) => {
    selectAllOnDoubleClick(e)
    void copyText(text).then((ok) =>
      ok ? toast.success(t(doneKey)) : toast.error(t('common.copyFailed')),
    )
  }
}

/*
 * 卡片上四个弹窗（成员/信息/管理/删除确认）与项目详情弹窗**平级**——后者是可拖拽宿主，
 * z 取 nextZIndex()（从 51 起），而这四个走 shadcn 默认 z-50，项目详情弹窗打开时会被整块压住，
 * 表现为「点了成员没反应」（弹窗确实开了，只是被盖住）。故统一走 useOverlayZ 在打开时置顶。
 *
 * 遮罩同步抬升（DialogContent raiseOverlay）：四者都是顶层（DialogDepthContext depth=0），
 * 默认遮罩恒 z-50，只抬 content 的话被压住的项目详情弹窗不会变暗，两层弹窗像硬叠在一起。
 * 这四个弹窗不是兄弟多开，抬遮罩不会引发兄弟互压（见 dialog.tsx 顶部注释）。
 */

export function NamespaceCard({
  ns,
  loading = false,
  onToggleFavorite,
  onOpenProject,
  onDeleted,
  onChanged,
  dragHandle,
}: {
  ns: NamespaceModel
  /** 空间刷新中（其他用户部署/删除触发 ReloadProjects）：整卡覆盖层 + spinner，对齐旧版 ItemCard 的 Spin */
  loading?: boolean
  onToggleFavorite: (ns: NamespaceModel) => void
  /** 打开项目详情弹窗：弹窗状态已提升到工作台层（URL ?open= 持久化），卡片只上报点击 */
  onOpenProject: (p: ProjectModel) => void
  /** 删除命名空间成功后回调（携带空间 id，供工作台关闭该空间下已打开的弹窗） */
  onDeleted: (nsId: number) => void
  /** 空间内项目/配置变更回调（携带空间 id，供工作台按空间详情原地刷新）。稳定引用才让 memo 生效 */
  onChanged: (nsId: number) => void
  /** 拖拽排序手柄（关注 Tab 启用时注入）：渲染在右上图标簇最左端，不传入则不显示 */
  dragHandle?: ReactNode
}) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // 删除二次确认的「输入空间名」防误触：只有逐字敲对空间名才放行删除按钮
  const [confirmText, setConfirmText] = useState('')
  // 创建项目弹窗
  const [createOpen, setCreateOpen] = useState(false)
  // 项目 >6 时折叠：只展示按更新时间排序最新的 6 个，其余折叠（点击展开/收起）
  const [projectsExpanded, setProjectsExpanded] = useState(false)

  // 管理弹窗：私有/成员/转让（描述编辑已上移到卡片内联）
  const [manageOpen, setManageOpen] = useState(false)
  // 成员弹窗：点击底部成员区打开，列出全部成员
  const [membersOpen, setMembersOpen] = useState(false)
  // 空间信息弹窗：点标题左侧图标打开，聚合管理员 / 空间资源总使用量 / 空间访问地址
  const [infoOpen, setInfoOpen] = useState(false)
  // 四个弹窗的 z：打开时置顶，压过同级的项目详情弹窗（可拖拽宿主 z≥51）
  const confirmZ = useOverlayZ(confirmOpen)
  const manageZ = useOverlayZ(manageOpen)
  const membersZ = useOverlayZ(membersOpen)
  const infoZ = useOverlayZ(infoOpen)
  const [isPrivate, setIsPrivate] = useState(ns.private)
  const [membersList, setMembersList] = useState<string[]>([])
  const [transferEmail, setTransferEmail] = useState('')
  const [saving, setSaving] = useState(false)
  // 管理门控对齐后端 access.go：admin 绕过 owner 校验，普通用户仅创建者可见
  const isOwner = (user?.roles.includes('mars_admin') ?? false) || ns.creatorEmail === user?.email
  // 展示用成员（创建者合成进列表），卡片计数/头像/成员弹窗统一用它
  const members = displayMembers(ns)
  // 项目内联列表折叠：>6 时按更新时间降序保留最新 6 个，其余折叠；展开时展示全部（同一排序，折叠/展开不重排）。
  // 小列表（≤6）不排序、不折叠，保持后端原始顺序（避免常见布局变动）
  const projectCount = ns.projects.length
  const foldProjects = projectCount > 6
  const visibleProjects = foldProjects
    ? [...ns.projects]
        .sort(
          (a, b) =>
            (b.updatedAt ? new Date(b.updatedAt).getTime() : 0) -
            (a.updatedAt ? new Date(a.updatedAt).getTime() : 0),
        )
        .slice(0, projectsExpanded ? projectCount : 6)
    : ns.projects
  const foldedCount = foldProjects ? projectCount - 6 : 0
  // 删除确认按钮的放行条件：忽略首尾空白后与空间名完全一致（粘贴带空格不算数）
  const confirmMatched = confirmText.trim() === ns.name

  // 仅在弹窗打开瞬间从当前 ns 快照表单字段，避免父级刷新 ns 时冲掉未保存的编辑
  useEffect(() => {
    if (!manageOpen) return
    setIsPrivate(ns.private)
    setMembersList(ns.members.map((m) => m.email))
    setTransferEmail('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manageOpen])

  const copyOnDoubleClick = makeDoubleClickCopy(t)

  const toggleFavorite = async () => {
    if (busy) return
    setBusy(true)
    const prev = ns.favorite
    onToggleFavorite({ ...ns, favorite: !prev }) // 乐观更新
    try {
      const { error } = await api.POST(API.namespacesFavorite, {
        body: { id: ns.id, favorite: !prev },
      })
      if (error) {
        onToggleFavorite({ ...ns, favorite: prev }) // 失败回滚
        throw new Error(error.message ?? String(error))
      }
      toast.success(!prev ? t('workbench.favoriteSuccess') : t('workbench.unfavoriteSuccess'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setDeleting(true)
    try {
      const { error } = await api.DELETE(API.namespacesDetail, {
        params: { path: { id: ns.id } },
      })
      if (error) throw new Error(error.message ?? String(error))
      setConfirmOpen(false)
      setConfirmText('')
      toast.success(t('workbench.deleteSuccess', { name: ns.name }))
      onDeleted(ns.id)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setDeleting(false)
    }
  }

  /** 一次提交全部空间配置（私有/成员/转让），由后端 update_config 单事务原子落库；
   *  转让管理员非空才随配置一并转让，转让后当前用户不再是 owner，统一关闭弹窗。 */
  const saveConfig = async () => {
    if (saving) return
    setSaving(true)
    try {
      const email = transferEmail.trim()
      const { error } = await api.POST(API.namespacesUpdateConfig, {
        body: {
          id: ns.id,
          private: isPrivate,
          emails: membersList,
          ...(email ? { newAdminEmail: email } : {}),
        },
      })
      if (error) throw new Error(error.message ?? String(error))
      // 按实际改动分派具体消息：成员增删优先（对齐「空间成员添加成功」诉求），
      // 其次私有/转让，无差异改动兜底「空间配置已更新」
      const prevMembers = ns.members.map((m) => m.email)
      const added = membersList.filter((m) => !prevMembers.includes(m))
      const removed = prevMembers.filter((m) => !membersList.includes(m))
      const membersChanged = added.length > 0 || removed.length > 0
      const privateChanged = isPrivate !== ns.private
      if (membersChanged && removed.length === 0) {
        toast.success(t('workbench.membersAdded'))
      } else if (membersChanged && added.length === 0) {
        toast.success(t('workbench.membersRemoved'))
      } else if (membersChanged) {
        toast.success(t('workbench.membersSaved'))
      } else if (privateChanged) {
        toast.success(t('workbench.privateSaved'))
      } else if (email) {
        toast.success(t('workbench.transferSaved'))
      } else {
        toast.success(t('workbench.configSaved'))
      }
      setManageOpen(false)
      onChanged(ns.id)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="group relative flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-4 transition-[box-shadow,border-color] hover:border-primary/40 hover:shadow-xl hover:shadow-ink/20">
      {/* 头部：左侧 36px 正方形图标块与标题行顶对齐；右侧分上下两行 = 标题行(名称+操作簇) / 描述行 */}
      <div className="group/top flex items-start gap-2.5">
        {/* 标题左侧图标块 = 「空间信息」入口：管理员 / 空间资源总使用量 / 空间访问地址三块内容收进同一弹窗，
            顶部图标簇不再各占一位（原三个 popover 触发图标已移除）。
            悬停/聚焦换成问号并左右摆动（animate-icon-wobble）——问号是「这里是什么」的语义提示，
            暗示可点开看详情。纯 CSS 显隐切换（group-hover/focus-visible），不引入 React 状态、不额外渲染 */}
        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          aria-label={t('workbench.namespaceInfo')}
          title={t('workbench.namespaceInfo')}
          className="group/info flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Icon
            name="namespace"
            className="text-[16px] group-hover/info:hidden group-focus-visible/info:hidden"
          />
          {/* 问号比默认图标大一号（20px vs 16px）：裸问号笔画只占 24 网格的六成，
              同字号下视觉重量明显轻于空间图标，放大补回来 */}
          <Icon
            name="question"
            className="hidden animate-icon-wobble text-[20px] group-hover/info:block group-focus-visible/info:block"
          />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            {/* 左组：title + 私有 包一个 div（天然宽度，不 flex-1 撑宽，私有紧贴名称）；操作簇由 justify-between 推到最右 */}
            <div className="flex min-w-0 items-center gap-2">
              {/* 双击标题：整选 + 复制空间名称（见 copyOnDoubleClick）；title 提示交互，复制反馈走 toast */}
              <span
                className="min-w-0 truncate text-[14px] font-bold text-ink"
                title={t('workbench.copyNameTip')}
                onDoubleClick={copyOnDoubleClick(ns.name, 'workbench.copyName')}
              >
                {ns.name}
              </span>
              {ns.private && <Tag tone="accent" className="shrink-0">{t('workbench.private')}</Tag>}
            </div>
            {/* 右组贴最右，紧凑图标簇（gap-0 无间距）。拖拽手柄（关注 Tab）插在最左端，与关注星同一交互样式；
                管理员/资源用量/访问地址已收进左侧图标块的「空间信息」弹窗 */}
            <div className="flex shrink-0 items-center gap-0">
              {dragHandle}
              {/* 关注星：主题色实心填充（随换肤）；未关注为描边淡色 */}
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={toggleFavorite}
                aria-pressed={ns.favorite}
                className={`${
                  ns.favorite ? 'text-primary hover:text-primary' : 'text-faint'
                }`}
                title={ns.favorite ? t('workbench.unfavorite') : t('workbench.favorite')}
                aria-label={ns.favorite ? t('workbench.unfavorite') : t('workbench.favorite')}
              >
                <Icon name="star" className={`size-4 ${ns.favorite ? 'fill-current' : ''}`} />
              </Button>
            </div>
          </div>
          <NamespaceDescription
            text={ns.description}
            namespaceId={ns.id}
            canEdit={isOwner}
            onChanged={onChanged}
          />
        </div>
      </div>

      {/* 项目内联列表：点击打开项目详情弹窗（可同时开多个）。md 起一行 2 个（对齐旧版 Col md={12}）。
          >6 时折叠（只渲染最新 6 个，底部展开/收起切换） */}
      {projectCount > 0 && (
        <>
          <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
            {visibleProjects.map((p) => (
              <ProjectRow
                key={p.id}
                project={p}
                namespaceName={ns.name}
                onClick={() => onOpenProject(p)}
              />
            ))}
          </div>
          {foldProjects && (
            <Button
              variant="dashed"
              size="xs"
              className="w-full"
              onClick={() => setProjectsExpanded((v) => !v)}
            >
              <Icon name={projectsExpanded ? 'collapse' : 'expand'} className="text-[12px]" />
              {projectsExpanded
                ? t('workbench.collapseProjects')
                : t('workbench.expandProjects', { count: foldedCount })}
            </Button>
          )}
        </>
      )}

      {/* 新建项目入口（旧版虚线按钮） */}
      <Button variant="dashed" size="xs" className="w-full" onClick={() => setCreateOpen(true)}>
        <Icon name="plus" className="text-[12px]" />
        {t('workbench.addProject')}
      </Button>

      {/* 底部：成员 + 项目数 + 删除 */}
      <div className="mt-auto flex items-center justify-between border-t border-line pt-3">
        {/* 成员区：点击弹窗展示全部成员 */}
        <button
          type="button"
          onClick={() => setMembersOpen(true)}
          aria-label={t('workbench.membersLabel')}
          title={t('workbench.membersLabel')}
          className="flex items-center gap-2 rounded-md px-1 py-0.5 transition-colors hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <div className="flex -space-x-1.5">
            {members.slice(0, 3).map((m) => (
              <Avatar key={m.id} className="size-5 ring-2 ring-surface">
                <AvatarFallback
                  title={m.email}
                  className="bg-primary-soft font-mono text-[10px] font-bold text-primary"
                >
                  {m.email[0]?.toUpperCase() ?? ''}
                </AvatarFallback>
              </Avatar>
            ))}
          </div>
          <span className="font-mono text-[11px] text-faint">
            {members.length} {t('workbench.members')}
          </span>
        </button>
        <div className="flex items-center gap-1">
          {/* 空间 ID 已移入「空间信息」弹窗标题行（名称可改、ID 稳定，排障对账时一眼定位），footer 只留项目数 */}
          <span className="flex items-center gap-1 rounded-md bg-raised px-2 py-1 font-mono text-[11px] text-mute">
            <Icon name="project" className="text-[12px]" />
            {ns.projects.length}
          </span>
          {/* 空间配置（管理）置于底部，与删除并列 */}
          {isOwner && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setManageOpen(true)}
              aria-label={t('workbench.manage')}
              title={t('workbench.manage')}
              className="text-faint hover:text-primary"
            >
              <Icon name="gear" className="size-4" />
            </Button>
          )}
          {/* 删除同样仅 owner 可见（对齐旧版 ItemCard useIsOwned 包裹删除按钮） */}
          {isOwner && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                setConfirmText('')
                setConfirmOpen(true)
              }}
              className="text-faint opacity-60 transition-[background-color,border-color,box-shadow,color,scale,opacity] hover:opacity-100 hover:text-err focus-visible:opacity-100"
              title={t('workbench.deleteNamespace')}
            >
              <Icon name="close" className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {/* 成员弹窗：点击底部成员区打开，列出全部成员（owner 行打「所有者」标记） */}
      <Dialog open={membersOpen} onOpenChange={(o) => !o && setMembersOpen(false)}>
        <DialogContent className="sm:max-w-md" style={{ zIndex: membersZ }} raiseOverlay>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <Icon name="user" className="text-[14px]" />
              {t('workbench.membersLabel')}
              <span className="font-mono text-[12px] text-mute">· {ns.name}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex max-h-[50vh] flex-col gap-0.5 overflow-y-auto py-1">
            {members.length === 0 ? (
              <div className="px-2 py-6 text-center text-[13px] text-faint">
                {t('common.empty')}
              </div>
            ) : (
              members.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-raised"
                >
                  <Avatar className="size-6">
                    <AvatarFallback className="bg-primary-soft font-mono text-[10px] font-bold text-primary">
                      {m.email[0]?.toUpperCase() ?? ''}
                    </AvatarFallback>
                  </Avatar>
                  {/* 双击邮箱：整选 + 复制（成员邮箱常要转发/粘贴，双击即得） */}
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink"
                    title={t('workbench.copyMemberEmailTip')}
                    onDoubleClick={copyOnDoubleClick(m.email, 'workbench.copyMemberEmail')}
                  >
                    {m.email}
                  </span>
                  {m.email === ns.creatorEmail && (
                    <Tag tone="accent">{t('workbench.ownerTag')}</Tag>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* 空间信息弹窗：标题左侧图标触发，聚合管理员 / 资源用量 / 访问地址 */}
      <NamespaceInfoDialog
        ns={ns}
        open={infoOpen}
        onOpenChange={setInfoOpen}
        z={infoZ}
        onOpenProject={onOpenProject}
      />

      {/* 管理弹窗（仅 owner）：私有/成员/转让（描述编辑已上移到卡片内联） */}
      <Dialog open={manageOpen} onOpenChange={(o) => !o && setManageOpen(false)}>
        <DialogContent className="sm:max-w-lg" style={{ zIndex: manageZ }} raiseOverlay>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <Icon name="gear" className="text-[14px]" />
              {t('workbench.manage')}
              <span className="font-mono text-[12px] text-mute">· {ns.name}</span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-5 py-1">
            {/* 私有 */}
            <div className="space-y-1.5">
              <div className="text-[12px] text-mute">{t('workbench.privateLabel')}</div>
              <div className="flex items-center justify-between rounded-md border border-line px-3 py-2">
                <span className="text-[13px] text-ink">{t('workbench.private')}</span>
                <Switch checked={isPrivate} onCheckedChange={setIsPrivate} />
              </div>
            </div>

            {/* 成员 —— ⚠️ 容器用 flex + gap，不能写 space-y 系列：space-y 靠子元素 margin-block
                生效，而 <label> 默认 display:inline，行内元素的垂直 margin 不参与布局，间距会静默失效
                （实测盒距只剩 3px）。flex 把 label 块级化，gap 才真正落下去 */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[12px] text-mute">{t('workbench.membersLabel')}</label>
              <MemberInput
                value={membersList}
                onChange={setMembersList}
                placeholder={t('workbench.membersPlaceholder')}
              />
              <p className="text-[11px] text-faint">{t('workbench.membersTip')}</p>
            </div>

            {/* 转让所有权 —— 同「成员」：label 是行内元素，必须 flex 块级化后 gap 才生效 */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[12px] text-mute">{t('workbench.transferLabel')}</label>
              <Input
                value={transferEmail}
                onChange={(e) => setTransferEmail(e.target.value)}
                placeholder={t('workbench.transferPlaceholder')}
              />
              <p className="text-[11px] text-faint">
                {t('workbench.transferTip', { email: ns.creatorEmail })}
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setManageOpen(false)} disabled={saving}>
              {t('common.cancel')}
            </Button>
            <Button onClick={saveConfig} disabled={saving}>
              {saving && <Icon name="loader" className="size-4 animate-spin" />}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认：目标名回显 + 一句「如误删除，可联系管理员恢复」+ 输入空间名放行删除按钮。
          误删空间会连带软删其下项目并物理卸载 helm release，是本平台破坏性最强的操作，
          光一个「确定/取消」挡不住手滑——真正的闸是「照抄空间名」，说明文字只留必要信息。 */}
      <Dialog
        open={confirmOpen}
        onOpenChange={(o) => {
          setConfirmOpen(o)
          if (!o) setConfirmText('')
        }}
      >
        <DialogContent className="max-w-md" style={{ zIndex: confirmZ }} raiseOverlay>
          <DialogHeader>
            <DialogTitle>{t('workbench.deleteNamespace')}</DialogTitle>
          </DialogHeader>
          {/* 段距用 gap 不用 space-y：同理（space-y 的 margin 对行内 label 无效，见下方内层容器注释） */}
          <div className="flex flex-col gap-2">
            {/* 目标名走 Trans 内嵌标签：译者可控语序，也免了「…吗？」后再接一个悬空「名字？」的重复疑问。
                名字「红色 + 加粗」与下方「照抄的名字」同款高亮——原先深色常规字重混在句子里不显眼。
                ⚠️ 「及其下所有项目」不能从文案里删：删空间会连带软删其下全部项目 + 物理卸载 helm release，
                是本平台破坏性最强的操作，后果必须写在用户点「删除」前正对着的那句话里。 */}

            <p className="text-[13px] leading-snug text-mute">
              <Trans
                i18nKey="workbench.deleteConfirm"
                values={{ name: ns.name }}
                components={{ name: <span className="mx-1 font-semibold text-err" /> }}
              />
            </p>
            <p className="text-[13px] leading-snug text-mute">{t('workbench.deleteRecoverableTip')}</p>
            {/* ⚠️ 必须用 flex + gap，不能改回 space-y 系列：space-y 是靠子元素 margin-block 实现的，
                而 <label> 默认 display:inline —— 行内元素的垂直 margin 根本不参与布局，间距会静默失效。
                实测原写法的 margin-block-end 算出来是 6px，标签到输入框的真实盒距却只有 3px（作者本意
                的 6px 全部蒸发）；把值调到 10px 也一样无效。flex 会把 label 块级化，gap 才真正落下去。
                间隙 10px 刻意大于段落间的 8px：让「说明文字」抱团、「输入控件」自成一组。 */}
            <div className="flex flex-col gap-2.5">
              <label className="text-[12px] text-mute" htmlFor={`ns-delete-confirm-${ns.id}`}>
                {/* Trans 渲染内嵌标签：待输入的空间名红色加粗，与周围说明文字拉开对比，
                    防止用户在长句里看漏要照抄的名字（目标名必须一眼可辨）。select-all 让双击
                    （乃至单击）整段选中名称——原生双击以连字符为词边界，ductest-test 只会选中
                    「ductest」，用户照着复制会漏字符；user-select: all 把该 span 视作不可分割选区 */}
                <Trans
                  i18nKey="workbench.deleteTypeToConfirm"
                  values={{ name: ns.name }}
                  components={{ name: <span className="font-semibold text-err select-all" /> }}
                />
              </label>
              <Input
                id={`ns-delete-confirm-${ns.id}`}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={ns.name}
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-[12px]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleting || !confirmMatched}
              onClick={remove}
            >
              {deleting && <Icon name="loader" className="size-4 animate-spin" />}
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 创建项目弹窗：成功后刷新该卡片项目列表。Suspense fallback=null：弹窗懒加载完成即弹出 */}
      <Suspense fallback={null}>
        <CreateProjectModal
          namespaceId={ns.id}
          namespaceName={ns.name}
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onChanged={() => onChanged(ns.id)}
        />
      </Suspense>

      {/* 空间刷新中覆盖层：别人对该空间部署/删除时整卡置 loading，刷新完成即消失（对齐旧版 Spin spinning=loading） */}
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-surface/70 backdrop-blur-[2px]">
          <Icon name="loader" className="size-5 animate-spin text-primary" />
        </div>
      )}
    </div>
  )
}

/**
 * 空间描述（对齐旧版 ItemCard 做法）：点击 Popover，内含 TextArea(rows=5) + 提交按钮的表单。
 * - 有描述：单行省略 + 悬浮卡片看全文；悬浮显示铅笔图标可再编辑。
 * - 无描述且可编辑：悬浮显示「暂无描述，点击添加」，点击弹出编辑表单。
 * - 无描述且不可编辑：「未知」占位。
 * 描述编辑入口放在卡片上，而非底部管理弹窗。
 */
function NamespaceDescription({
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

/**
 * 空间信息弹窗里的单个字段：标签在上、值在下，供多列栅格排布。
 * 值统一 truncate，避免长相对时间/文案把栅格撑破。
 */
function InfoCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[12px] text-faint">{label}</span>
      <span className="min-w-0 truncate text-[13px] text-ink">{children}</span>
    </div>
  )
}

/** 弹窗分组标题：图标 + 文本，统一字号/间距/颜色（管理员/基础信息/资源/概况/地址/明细共用）。 */
function SectionTitle({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 text-[13px] text-mute">
      <Icon name={icon} className="text-[13px]" />
      {children}
    </div>
  )
}

/**
 * 相对时间：主展示 humanize（排障扫读友好），悬停 title 看精确时间。
 * 空值/非法时间落 '-'（humanizeDateTime 对无法解析的输入返回空串）。
 */
function RelativeTime({ value }: { value: string }) {
  const humanized = humanizeDateTime(value)
  if (!humanized) return <span className="text-faint">-</span>
  return (
    <time dateTime={value} title={formatDateTime(value)}>
      {humanized}
    </time>
  )
}

/** 空间项目概况汇总（纯函数，便于单测）：部署状态分布 / 休眠数 / 最近活跃时间。 */
interface ProjectSummary {
  deployed: number
  deploying: number
  failed: number
  unknown: number
  sleeping: number
  lastActiveAt: string
}

/**
 * 从项目快照计算概况。时间不可解析的项目不参与「最近活跃」判定（视为最旧）。
 */
function summarizeProjects(projects: ProjectModel[]): ProjectSummary {
  const summary: ProjectSummary = {
    deployed: 0,
    deploying: 0,
    failed: 0,
    unknown: 0,
    sleeping: 0,
    lastActiveAt: '',
  }
  let lastActiveMs = 0
  for (const p of projects) {
    switch (p.deployStatus) {
      case 'StatusDeployed':
        summary.deployed++
        break
      case 'StatusDeploying':
        summary.deploying++
        break
      case 'StatusFailed':
        summary.failed++
        break
      default:
        summary.unknown++
    }
    if (p.hibernateEnabled && p.hibernateState === 'sleeping') summary.sleeping++
    const updatedMs = p.updatedAt ? new Date(p.updatedAt).getTime() : 0
    if (updatedMs > lastActiveMs) {
      lastActiveMs = updatedMs
      summary.lastActiveAt = p.updatedAt
    }
  }
  return summary
}

/** 按更新时间倒序（无法解析的时间视为最旧），返回新数组不改入参。 */
function sortProjectsByUpdatedAtDesc(projects: ProjectModel[]): ProjectModel[] {
  const ts = (v: string) => {
    const t = new Date(v).getTime()
    return Number.isNaN(t) ? 0 : t
  }
  return [...projects].sort((a, b) => ts(b.updatedAt) - ts(a.updatedAt))
}

/**
 * 单行截断文本：悬停即展示全文，交互与「空间访问地址」的 EndpointUrl 一致——
 * 受控 Tooltip（open = hover）+ nextZIndex() 抬到弹窗之上，否则默认 z-50 会被弹窗遮住。
 * `display` 是单元格可见文本（提交只显示短 SHA），`full` 是悬浮全文（完整 SHA）；
 * 三者（分支/提交/提交标题）不做「是否省略」判断，一律可悬停看全量。
 * TooltipProvider 由外层 ProjectDetailTable 统一提供（一行一 provider 会重复挂载）。
 */
function TruncatedText({
  display,
  full = display,
  mono = false,
}: {
  display: string
  full?: string
  mono?: boolean
}) {
  const [hover, setHover] = useState(false)
  const [tipZ, setTipZ] = useState(50)

  if (!display) return <span className="text-faint">-</span>

  return (
    <Tooltip open={hover} onOpenChange={() => {}}>
      <TooltipTrigger asChild>
        <span
          className={`block min-w-0 truncate text-mute${mono ? ' font-mono' : ''}`}
          onMouseEnter={() => {
            setTipZ(nextZIndex())
            setHover(true)
          }}
          onMouseLeave={() => setHover(false)}
        >
          {display}
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        style={{ zIndex: tipZ }}
        className={`max-w-[min(480px,80vw)] text-wrap text-[12px] leading-relaxed${mono ? ' font-mono' : ''}`}
      >
        {full}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * 项目明细表格列模板：ID / 名称 / 版本 / 分支 / 提交 / 提交标题 / 创建时间 / 更新时间 / 更新人 / 操作。
 * 表头与数据行共用同一份定义，避免两处栅格漂移导致列错位。
 */
const PROJECT_DETAIL_GRID_COLS =
  'grid-cols-[3.5rem_minmax(0,1fr)_3.5rem_minmax(0,7rem)_4.5rem_minmax(0,1.6fr)_6.5rem_6.5rem_minmax(0,8rem)_4rem]'

/**
 * 项目明细单行：10 列栅格对齐表头，名称双击整选、休眠态挂 zzz、行尾「查看」按钮。
 * 版本/Git/更新人直接取自命名空间接口的嵌套项目（后端已补齐列），不额外请求详情。
 */
function ProjectDetailRow({
  project: p,
  onOpen,
}: {
  project: ProjectModel
  onOpen: (p: ProjectModel) => void
}) {
  const { t } = useTranslation()
  const commit = p.gitCommit ?? ''
  return (
    <div
      className={`grid ${PROJECT_DETAIL_GRID_COLS} items-center gap-2 rounded px-2 py-1 text-[12px]`}
    >
      <span className="font-mono text-mute">{p.id}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <DeployStatusIcon status={p.deployStatus} />
        <span
          className="truncate text-ink"
          title={p.name}
          onDoubleClick={selectAllOnDoubleClick}
        >
          {p.name}
        </span>
        {/* 休眠中：名称右侧挂 zzz（与卡片项目行同款信号），hover 看说明 */}
        {p.hibernateEnabled && p.hibernateState === 'sleeping' && (
          <span className="flex shrink-0 items-center" title={t('workbench.sleepingProjects')}>
            <Icon
              name="zzz"
              className="size-3.5 text-hibernate"
              role="img"
              aria-hidden={false}
              aria-label={t('workbench.sleepingProjects')}
            />
          </span>
        )}
      </span>
      <span className="font-mono text-mute">{p.version ? `v${p.version}` : '-'}</span>
      <TruncatedText display={p.gitBranch ?? ''} mono />
      <TruncatedText display={commit.slice(0, 7)} full={commit} mono />
      <TruncatedText display={p.gitCommitTitle ?? ''} />
      <span className="truncate text-mute">
        <RelativeTime value={p.createdAt} />
      </span>
      <span className="truncate text-mute">
        <RelativeTime value={p.updatedAt} />
      </span>
      <span className="truncate font-mono text-mute" title={p.updatedBy || undefined}>
        {p.updatedBy || '-'}
      </span>
      <span className="flex justify-end">
        <Button type="button" variant="outline" size="xs" onClick={() => onOpen(p)}>
          {t('common.view')}
        </Button>
      </span>
    </div>
  )
}

/**
 * 项目明细表：表头 + 按更新时间倒序的行 + 滚动容器。
 * 横向滚动放在外框：表头与数据行同属这个滚动容器，窄屏时一起横移不脱列。
 * TooltipProvider 在此统一提供（分支/提交/提交标题的悬浮全文共用），避免每单元格各挂一个。
 */
function ProjectDetailTable({
  projects,
  onOpen,
}: {
  projects: ProjectModel[]
  onOpen: (p: ProjectModel) => void
}) {
  const { t } = useTranslation()
  const sortedProjects = sortProjectsByUpdatedAtDesc(projects)
  return (
    <TooltipProvider delayDuration={100}>
      <div className="min-w-0 overflow-x-auto rounded-md border border-line p-1">
        {projects.length === 0 ? (
          <div className="px-2 py-1.5 text-[13px] text-faint">{t('common.empty')}</div>
        ) : (
          <>
            <div
              className={`grid ${PROJECT_DETAIL_GRID_COLS} items-center gap-2 px-2 pb-1 pt-1 text-[11px] text-faint`}
            >
              <span>{t('project.projectId')}</span>
              <span>{t('common.name')}</span>
              <span>{t('project.version')}</span>
              <span>{t('project.branch')}</span>
              <span>{t('project.commit')}</span>
              <span>{t('workbench.projectCommitTitle')}</span>
              <span>{t('workbench.createdAt')}</span>
              <span>{t('workbench.projectUpdatedAt')}</span>
              <span>{t('workbench.projectUpdatedBy')}</span>
              <span />
            </div>
            <div className="flex max-h-[22rem] flex-col overflow-y-auto">
              {sortedProjects.map((p) => (
                <ProjectDetailRow key={p.id} project={p} onOpen={onOpen} />
              ))}
            </div>
          </>
        )}
      </div>
    </TooltipProvider>
  )
}

/**
 * 空间信息弹窗：卡片左上图标触发，聚合原先顶部三个图标 popover 的内容——
 * 管理员邮箱（creator_email）/ 空间资源总使用量（懒拉 metricsNamespaceCpuMemory）/ 空间访问地址（懒拉 endpointsNamespace）。
 * 两块远端数据都在弹窗打开时拉取、各带「已加载则短路」的缓存，语义与原 popover 一致（不问不拉、拉过不重拉）。
 * 基础信息、项目概况与项目明细全部直接取自 ns 快照（列表/详情接口的嵌套项目已带
 * deployStatus/休眠态/version/git/updated_by），项目明细不再发任何额外请求。
 */
function NamespaceInfoDialog({
  ns,
  open,
  onOpenChange,
  z,
  onOpenProject,
}: {
  ns: NamespaceModel
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 顶层弹窗 z（打开时取 nextZIndex()）：压过同级可拖拽的项目详情弹窗 */
  z: number
  /** 明细行尾「查看」按钮：先收起信息弹窗，再打开项目详情，避免两个弹层叠加 */
  onOpenProject: (p: ProjectModel) => void
}) {
  const { t } = useTranslation()
  const copyOnDoubleClick = makeDoubleClickCopy(t)
  // 基础信息/项目概况/明细全部取自 ns 快照；空间下项目数有限，渲染时现算即可。
  const members = displayMembers(ns)
  const summary = summarizeProjects(ns.projects)
  const [usage, setUsage] = useState<{ cpu: string; memory: string } | null>(null)
  const [eps, setEps] = useState<ServiceEndpointModel[]>([])
  const [epsLoaded, setEpsLoaded] = useState(false)

  /** 资源用量：拉不到就落 '-' 占位（不让弹窗卡在 loading） */
  const fetchUsage = () => {
    if (usage) return
    api
      .GET(API.metricsNamespaceCpuMemory, { params: { path: { namespaceId: ns.id } } })
      .then(({ data }) => {
        if (data) setUsage({ cpu: data.cpu, memory: data.memory })
      })
      .catch(() => setUsage({ cpu: '-', memory: '-' }))
  }

  /** 访问地址：失败也置 loaded，落到「暂无」空态 */
  const fetchEndpoints = () => {
    if (epsLoaded) return
    api
      .GET(API.endpointsNamespace, { params: { path: { namespaceId: ns.id } } })
      .then(({ data }) => {
        setEps(data?.items ?? [])
        setEpsLoaded(true)
      })
      .catch(() => setEpsLoaded(true))
  }

  // 打开即并发拉两块（依赖只挂 open：ns 变更会重建卡片，闭包里的 ns.id 恒为当次卡片的空间）。
  // 项目明细的版本/Git/更新人直接取自命名空间接口的嵌套项目，无额外请求。
  useEffect(() => {
    if (!open) return
    fetchUsage()
    fetchEndpoints()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const copyUrl = async (url: string) => {
    const ok = await copyText(url)
    if (ok) toast.success(t('common.copied'))
    else toast.error(t('common.copyFailed'))
  }

  /** 明细行尾「查看」按钮：先收起信息弹窗，再打开项目详情，避免两个弹层叠在一起 */
  const openProject = (p: ProjectModel) => {
    onOpenChange(false)
    onOpenProject(p)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* max-h + overflow：新增基础信息/项目概况/项目明细后内容变高，矮屏（~700px）会超出视口，
          整块内容区滚动，避免顶部被裁掉；宽度放到 90rem（且保留视口左右各 1rem 安全边距），
          给 10 列明细（含提交标题 / 更新人 / 操作）留足横向空间 */}
      <DialogContent
        className="max-h-[calc(100vh-2rem)] gap-6 overflow-y-auto p-8 sm:w-[calc(100%-2rem)] sm:max-w-[90rem]"
        style={{ zIndex: z }}
        raiseOverlay
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px]">
            <Icon name="namespace" className="text-[17px]" />
            {t('workbench.namespaceInfo')}
            {/* 空间名 + ID 都走标签（Tag）而非 · 连缀纯文本：名称是弹窗主体用 accent 底、
                ID 是辅助标识用 mute 底，两个 chip 一深一浅即分层，扫读不再糊成一串。
                dot=false：Tag 的点是状态语义词，这里只是标识，不带状态含义。
                text-[13px] 覆盖 Tag 基类的 11px：全弹窗统一到「标题 15 / 正文 13」两级，
                chip 跟着正文走而非停在徽标层（Tag 用字符串拼接、经 Badge 的 cn() 兜底，
                后写的 text-* / font-* 覆盖基类，与 font-normal 同理） */}
            <Tag tone="accent" dot={false} className="font-mono text-[13px] font-normal">
              {ns.name}
            </Tag>
            <Tag tone="mute" dot={false} className="font-mono text-[13px] font-normal">
              ID {ns.id}
            </Tag>
          </DialogTitle>
        </DialogHeader>

        <div className="min-w-0 space-y-4 py-1">
          {/* 上方左右等宽两栏、内容均分：左列空间自身信息（管理员/基础信息/资源用量），
              右列项目概况 + 访问地址。项目明细是 10 列宽表，单独占满一整行。 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-3">
              {/* 管理员：双击邮箱整选 + 复制（与卡片标题、成员弹窗行同一交互） */}
              <div className="space-y-1.5">
                <SectionTitle icon="crown">{t('workbench.adminLabel')}</SectionTitle>
                <div className="rounded-md border border-line px-3 py-2.5">
                  <span
                    className="block truncate font-mono text-[13px] text-ink"
                    title={t('workbench.copyMemberEmailTip')}
                    onDoubleClick={copyOnDoubleClick(
                      ns.creatorEmail,
                      'workbench.copyMemberEmail',
                    )}
                  >
                    {ns.creatorEmail || t('common.unknown')}
                  </span>
                </div>
              </div>

              {/* 基础信息：访问权限 / 成员数 / 创建时间 / 配置更新时间 */}
              <div className="space-y-1.5">
                <SectionTitle icon="info">{t('workbench.basicInfo')}</SectionTitle>
                <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-md border border-line px-3 py-2.5">
                  <InfoCell label={t('workbench.accessLevel')}>
                    {ns.private ? t('workbench.private') : t('workbench.public')}
                  </InfoCell>
                  <InfoCell label={t('workbench.membersLabel')}>{members.length}</InfoCell>
                  <InfoCell label={t('workbench.createdAt')}>
                    <RelativeTime value={ns.createdAt} />
                  </InfoCell>
                  <InfoCell label={t('workbench.configUpdatedAt')}>
                    <RelativeTime value={ns.updatedAt} />
                  </InfoCell>
                </div>
              </div>

              {/* 空间资源总使用量 */}
              <div className="space-y-1.5">
                <SectionTitle icon="gauge">{t('workbench.spaceCpuMemory')}</SectionTitle>
                <div className="rounded-md border border-line px-3 py-2.5 font-mono text-[13px]">
                  {usage ? (
                    <div className="flex flex-col gap-0.5 text-ink">
                      <span>cpu: {usage.cpu || '-'}</span>
                      <span>memory: {usage.memory || '-'}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-faint">
                      <Icon name="loader" className="size-3 animate-spin" />
                      {t('common.loading')}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              {/* 项目概况：总数 / 休眠中 / 最近活跃 + 部署状态分布 */}
              <div className="space-y-1.5">
                <SectionTitle icon="project">{t('workbench.projectOverview')}</SectionTitle>
                <div className="space-y-2.5 rounded-md border border-line px-3 py-2.5">
                  <div className="grid grid-cols-3 gap-x-6 gap-y-2.5">
                    <InfoCell label={t('workbench.projectCount')}>
                      {ns.projects.length}
                    </InfoCell>
                    <InfoCell label={t('workbench.sleepingProjects')}>{summary.sleeping}</InfoCell>
                    <InfoCell label={t('workbench.lastActive')}>
                      {summary.lastActiveAt ? (
                        <RelativeTime value={summary.lastActiveAt} />
                      ) : (
                        <span className="text-faint">{t('workbench.neverActive')}</span>
                      )}
                    </InfoCell>
                  </div>
                  {/* 只展示命中数 > 0 的状态：0 值标签只会制造噪声；项目数 > 0 时至少命中一档 */}
                  {ns.projects.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                      <span className="mr-1 text-[12px] text-faint">
                        {t('workbench.deployStatus')}
                      </span>
                      {summary.deployed > 0 && (
                        <Tag tone="ok" dot={false}>
                          {t('project.statusDeployed')} {summary.deployed}
                        </Tag>
                      )}
                      {summary.deploying > 0 && (
                        <Tag tone="info" dot={false}>
                          {t('project.statusDeploying')} {summary.deploying}
                        </Tag>
                      )}
                      {summary.failed > 0 && (
                        <Tag tone="err" dot={false}>
                          {t('project.statusFailed')} {summary.failed}
                        </Tag>
                      )}
                      {summary.unknown > 0 && (
                        <Tag tone="warn" dot={false}>
                          {t('project.statusUnknown')} {summary.unknown}
                        </Tag>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 空间访问地址：http 链接可直接打开，右侧复制按钮 */}
              <div className="space-y-1.5">
                <SectionTitle icon="link">{t('workbench.endpoints')}</SectionTitle>
                {/* 外框只留 4px：行自带 px-2 py-1.5（悬停底色要贴边），外框再给 8px 会双层内缩。
                    min-w-0 overflow-hidden：这里显式兜底确保 flex 子行的 min-w-0 flex-1
                    truncate 拿到有效剩余空间 */}
                <div className="min-w-0 overflow-hidden rounded-md border border-line p-1">
                  {!epsLoaded ? (
                    <div className="flex items-center gap-1.5 px-2 py-1.5 text-[13px] text-faint">
                      <Icon name="loader" className="size-3 animate-spin" />
                      {t('common.loading')}
                    </div>
                  ) : eps.length === 0 ? (
                    <div className="px-2 py-1.5 text-[13px] text-faint">{t('common.empty')}</div>
                  ) : (
                    <div className="flex max-h-48 flex-col overflow-auto">
                      {eps.map((ep, i) => (
                        <div
                          key={i}
                          className="flex items-center gap-2 rounded-md px-2 py-1 text-[13px] hover:bg-raised"
                        >
                          <span className="shrink-0 font-medium text-ink">{ep.name}</span>
                          {ep.url.startsWith('http') ? (
                            <EndpointUrl url={ep.url} isLink className="font-mono" />
                          ) : (
                            <EndpointUrl url={ep.url} className="font-mono" />
                          )}
                          {(ep.svcName || ep.ingressName) && (
                            <Tag tone="info" dot={false} className="shrink-0">
                              {ep.svcName || ep.ingressName}
                            </Tag>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => copyUrl(ep.url)}
                            aria-label={t('common.copy')}
                            title={t('common.copy')}
                            className="shrink-0 text-faint hover:text-primary"
                          >
                            <Icon name="copy" className="text-[13px]" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 项目明细：单独占满整行（不挤在右栏里，「更新人」「提交标题」等列有完整横向空间）。
              按更新时间倒序、超高滚动；行尾「查看」按钮打开项目详情（行本身不响应点击） */}
          <div className="space-y-1.5">
            <SectionTitle icon="project">{t('workbench.projectDetails')}</SectionTitle>
            <ProjectDetailTable projects={ns.projects} onOpen={openProject} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
