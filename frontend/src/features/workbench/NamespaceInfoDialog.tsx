import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import { copyText } from '@/lib/copy'
import { formatDateTime } from '@/lib/format'
import { humanizeDateTime } from '@/lib/humanizeDateTime'
import { selectAllOnDoubleClick } from '@/lib/selection'
import { toast } from '@/lib/toast'
import { CopyButton } from '@/components/CopyButton'
import { TruncatedText as CommonTruncatedText } from '@/components/TruncatedText'
import { Icon, type IconName } from '@/components/Icons'
import { EndpointUrl } from '@/components/EndpointUrl'
import { Tag } from '@/components/ui'
import { Button } from '@/components/ui/shadcn/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/shadcn/tooltip'
import { DeployStatusIcon } from '@/features/projects/DeployStatusIcon'
import {
  displayMembers,
  makeDoubleClickCopy,
  sortProjectsByUpdatedAtDesc,
  summarizeProjects,
  type NamespaceModel,
  type ProjectModel,
  type ServiceEndpointModel,
} from './namespaceCardUtils'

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

/**
 * 表格单元格文本：空值落 '-'；非空走共享 TruncatedText（悬停即展示全文，tipZ 压过弹窗）。
 * `display` 是可见文本（提交只显示短 SHA），`full` 是悬浮全文（完整 SHA）；
 * 分支/提交/提交标题不做「是否省略」判断，一律可悬停看全量。
 */
function CellText({
  display,
  full = display,
  mono = false,
  tipZ,
}: {
  display: string
  full?: string
  mono?: boolean
  tipZ: number
}) {
  if (!display) return <span className="text-faint">-</span>
  return (
    <CommonTruncatedText
      text={display}
      full={full}
      alwaysTip
      mono={mono}
      tipZ={tipZ}
      className="block min-w-0 text-mute"
    />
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
  tipZ,
}: {
  project: ProjectModel
  onOpen: (p: ProjectModel) => void
  /** 弹窗内 tooltip 层级（需高于弹窗 content z-index） */
  tipZ: number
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
        <CommonTruncatedText
          text={p.name}
          className="min-w-0 text-ink"
          tipZ={tipZ}
          onDoubleClick={selectAllOnDoubleClick}
        />
        {/* 休眠中：名称右侧挂 zzz（与卡片项目行同款信号），hover 看说明 */}
        {p.hibernateEnabled && p.hibernateState === 'sleeping' && (
          <TooltipProvider delayDuration={100}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex shrink-0 items-center">
                  <Icon
                    name="zzz"
                    className="size-3.5 text-hibernate"
                    role="img"
                    aria-hidden={false}
                    aria-label={t('workbench.sleepingProjects')}
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" style={{ zIndex: tipZ }}>
                {t('workbench.sleepingProjects')}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </span>
      <span className="font-mono text-mute">{p.version ? `v${p.version}` : '-'}</span>
      <CellText display={p.gitBranch ?? ''} mono tipZ={tipZ} />
      <CellText display={commit.slice(0, 7)} full={commit} mono tipZ={tipZ} />
      <CellText display={p.gitCommitTitle ?? ''} tipZ={tipZ} />
      <span className="truncate text-mute">
        <RelativeTime value={p.createdAt} />
      </span>
      <span className="truncate text-mute">
        <RelativeTime value={p.updatedAt} />
      </span>
      {p.updatedBy ? (
        <CommonTruncatedText
          text={p.updatedBy}
          className="min-w-0 font-mono text-mute"
          tipZ={tipZ}
        />
      ) : (
        <span className="font-mono text-mute">-</span>
      )}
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
 */
function ProjectDetailTable({
  projects,
  onOpen,
  tipZ,
}: {
  tipZ: number
  projects: ProjectModel[]
  onOpen: (p: ProjectModel) => void
}) {
  const { t } = useTranslation()
  const sortedProjects = sortProjectsByUpdatedAtDesc(projects)
  return (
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
              <ProjectDetailRow key={p.id} project={p} onOpen={onOpen} tipZ={tipZ} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * 空间信息弹窗：卡片左上图标触发，聚合原先顶部三个图标 popover 的内容——
 * 管理员邮箱（creator_email）/ 空间资源总使用量（懒拉 metricsNamespaceCpuMemory）/ 空间访问地址（懒拉 endpointsNamespace）。
 * 两块远端数据都在弹窗打开时拉取、各带「已加载则短路」的缓存，语义与原 popover 一致（不问不拉、拉过不重拉）。
 * 基础信息、项目概况与项目明细全部直接取自 ns 快照（列表/详情接口的嵌套项目已带
 * deployStatus/休眠态/version/git/updated_by），项目明细不再发任何额外请求。
 */
export function NamespaceInfoDialog({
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
        setUsage(data ? { cpu: data.cpu, memory: data.memory } : { cpu: '-', memory: '-' })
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
            <CopyButton text={String(ns.id)} />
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
                <div className="flex items-center gap-1.5 rounded-md border border-line px-3 py-2.5">
                  <CommonTruncatedText
                    text={ns.creatorEmail || t('common.unknown')}
                    className="min-w-0 flex-1 font-mono text-[13px] text-ink"
                    tipZ={z + 1}
                    onDoubleClick={
                      ns.creatorEmail
                        ? copyOnDoubleClick(ns.creatorEmail, 'workbench.copyMemberEmail')
                        : undefined
                    }
                  />
                  {ns.creatorEmail && <CopyButton text={ns.creatorEmail} />}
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
            <ProjectDetailTable projects={ns.projects} onOpen={openProject} tipZ={z + 1} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
