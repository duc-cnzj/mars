import type { IconName } from '@/components/Icons'
import type { TKey } from '@/i18n/keys'

/** 管理后台导航项：图标 + 词条键 + 路由目标（侧栏与命令面板共用同一份定义）。 */
interface AdminNavItem {
  icon: IconName
  labelKey: TKey
  to: string
  superOnly?: boolean
}

/**
 * 管理后台侧栏导航项：平台级治理视角，按职责分组自上而下：
 * 集群总览（资源治理）→ 核心业务前置（仓库 → 事件 → 令牌）→
 * 资源治理（项目活跃度 → 命名空间 → 空间资源）→ 账号与系统（用户 → 误删恢复 → 系统设置）；
 * 事件/令牌/用户复用普通入口组件（真实 API），操作审计已合并进事件页（管理员即看全平台）。
 */
export const ADMIN_NAV: AdminNavItem[] = [
  { icon: 'cluster', labelKey: 'nav.cluster', to: '/admin/cluster' },
  { icon: 'repo', labelKey: 'nav.repo', to: '/admin/repos' },
  // 全局休眠时间窗：仓库定时休眠的全局前置配置（管理员级、非超管专属），紧邻仓库管理
  { icon: 'clock', labelKey: 'nav.hibernate', to: '/admin/hibernate' },
  { icon: 'pulse', labelKey: 'nav.events', to: '/admin/events' },
  { icon: 'key', labelKey: 'nav.token', to: '/admin/tokens' },
  { icon: 'boxes', labelKey: 'nav.projects', to: '/admin/projects' },
  { icon: 'namespace', labelKey: 'nav.namespaces', to: '/admin/namespaces' },
  { icon: 'gauge', labelKey: 'nav.resources', to: '/admin/resources' },
  { icon: 'users', labelKey: 'nav.users', to: '/admin/users' },
  // 误删恢复仅超级管理员可见：会重建集群侧骨架（k8s namespace + docker secret），
  // 后端 namespace.Authorize 对 Restore 走 RequireSuperAdmin 强制名单。
  // 排在系统设置之前：排障（找回误删）比翻配置更常走，且同为超管专属项挨着更成组
  { icon: 'restore', labelKey: 'nav.restore', to: '/admin/restore', superOnly: true },
  // 系统设置仅超级管理员可见（后端 /api/admin/settings 已按 is_super_admin 门禁）
  { icon: 'gear', labelKey: 'nav.settings', to: '/admin/settings', superOnly: true },
]
