import type { MouseEvent } from 'react'
import type { components } from '@/api/schema'
import type { TKey } from '@/i18n/keys'
import { toast } from '@/lib/toast'
import { copyText } from '@/lib/copy'
import { selectAllOnDoubleClick } from '@/lib/selection'

export type NamespaceModel = components['schemas']['types.NamespaceModel']
export type ProjectModel = components['schemas']['types.ProjectModel']
export type ServiceEndpointModel = components['schemas']['types.ServiceEndpoint']
export type MemberModel = components['schemas']['types.MemberModel']

/**
 * 展示用成员列表：后端创建者只写 namespace.creator_email、不写入 members 表
 * （biz.Create 仅 SetCreatorEmail，无成员行插入），新命名空间 members 恒为空，
 * 导致卡片计数「0 成员」把创建者漏掉。这里把创建者合成进展示列表
 * （显式成员已含创建者时不叠加），计数/头像/成员弹窗三者一致。
 * 注意：管理弹窗的可编辑成员仍用原始 members——owner 归属走转让管理，不做 tag 删除入口。
 */
export function displayMembers(ns: NamespaceModel): MemberModel[] {
  if (!ns.creatorEmail) return ns.members
  if (ns.members.some((m) => m.email === ns.creatorEmail)) return ns.members
  // 合成行 id 用 0（哨兵，与 NamespaceManager.memberDisplayList 一致）：真实 member id 自增从 1 起，不冲突
  return [{ id: 0, email: ns.creatorEmail }, ...ns.members]
}

/** i18n 取词最小签名：只要「字面量 key → 文案」这一面（TKey 约束编译期防悬空 key）。
 *  不用 i18next TFunction / ReturnType<useTranslation>：前者的泛型在本仓 strict 下实例化过深，
 *  后者把 useTranslation 的泛型重载原样带出，同样报 TS2589。 */
type TFn = (key: TKey) => string

/**
 * 双击整选 + 复制（卡片标题→空间名称、成员/管理员邮箱共用）：
 * 整选给到视觉反馈（浏览器默认按「词」断选，mars-demo 只选到半截），复制结果走 toast。
 * 提到模块层是因为空间信息弹窗（NamespaceInfoDialog）也要用同一交互。
 */
export function makeDoubleClickCopy(t: TFn) {
  return (text: string, doneKey: TKey) => (e: MouseEvent<HTMLElement>) => {
    selectAllOnDoubleClick(e)
    void copyText(text).then((ok) =>
      ok ? toast.success(t(doneKey)) : toast.error(t('common.copyFailed')),
    )
  }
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
export function summarizeProjects(projects: ProjectModel[]): ProjectSummary {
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
export function sortProjectsByUpdatedAtDesc(projects: ProjectModel[]): ProjectModel[] {
  const ts = (v: string) => {
    const t = new Date(v).getTime()
    return Number.isNaN(t) ? 0 : t
  }
  return [...projects].sort((a, b) => ts(b.updatedAt) - ts(a.updatedAt))
}
