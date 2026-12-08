import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/schema'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import type { SearchableSelectOption } from '@/components/SearchableSelect'
import { aiBindingKey, type AIBinding } from './AIContext'

type NamespaceModel = components['schemas']['types.NamespaceModel']

/** 一次拉全量用于选择：绑定选择器与 `@` 提及菜单都只在打开时调用，不做分页交互。 */
const BINDING_LIST_PAGE_SIZE = 500

/**
 * 拉取可见空间/项目并装配成绑定选项（`空间` = 绑定整个空间，`空间/项目` = 只绑定该项目）。
 * AI 绑定条与输入框 `@` 提及菜单共用同一份装配逻辑，保证两处「哪些空间/项目可选」口径一致。
 *
 * - 懒加载：打开选择入口时才请求；失败后再次打开会重试；
 * - `extraBindings` 里已绑定但不在当前列表的旧项（项目已删/权限收紧）仍作为兜底选项，
 *   保证 chip 与提及菜单能显示原始值，不会凭空消失；
 * - 没有任何可见项目的空间不提供空间级选项（绑定一个没有可查询项目的空空间没有意义）。
 */
export function useAIBindingOptions(extraBindings: AIBinding[] = []) {
  const { t } = useTranslation()
  const [namespaces, setNamespaces] = useState<NamespaceModel[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  // 去重守卫用 ref 而不是 state：让 load 保持稳定身份，宿主把它放进 effect 依赖时
  // 不会因 loading 翻转反复触发；失败后不会自动形成「失败 → 重渲染 → 再请求」死循环。
  const namespacesRef = useRef<NamespaceModel[] | null>(null)
  const loadingRef = useRef(false)

  /** 按需拉一次可见空间/项目；已有数据或正在请求时复用。失败后下次显式调用会重试。 */
  const load = useCallback(() => {
    if (namespacesRef.current || loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setFailed(false)
    api
      .GET(API.namespaces, {
        params: { query: { page: 1, pageSize: BINDING_LIST_PAGE_SIZE } },
      })
      .then(({ data, error }) => {
        if (error) throw new Error(error.message ?? String(error))
        const items = data?.items ?? []
        namespacesRef.current = items
        setNamespaces(items)
      })
      .catch(() => setFailed(true))
      .finally(() => {
        loadingRef.current = false
        setLoading(false)
      })
  }, [])

  /** 选项 = 每个可见空间（绑定整个空间）+ 空间下的项目；label 用 `空间/项目` 全名，
   *  避免同名项目分不清所属空间；空间项标注「全部项目」，与单项目选项区分。
   *  排序：用户关注的空间（连同其项目）整体排在前面——`favorite` 由列表接口按当前用户回填；
   *  其余保持服务端顺序（关注列表的自定义 sort_order 只在 favorite=true 过滤时返回，
   *  这里不额外发请求，按分组稳定排序即可满足「关注的先展示」）。
   *  注意本 hook 不缓存跨组件实例的结果，@ 菜单与绑定选择器各自拉取一次。 */
  const options = useMemo<SearchableSelectOption[]>(() => {
    const ordered = [...(namespaces ?? [])].sort(
      // 稳定排序：关注(true)在前，同组内保持原有顺序
      (a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)),
    )
    const map = new Map<string, SearchableSelectOption>()
    for (const ns of ordered) {
      if (ns.projects.length === 0) continue
      map.set(ns.name, {
        value: ns.name,
        label: `${ns.name} · ${t('ai.bindingAllProjects')}`,
      })
      for (const p of ns.projects) {
        map.set(`${ns.name}/${p.name}`, {
          value: `${ns.name}/${p.name}`,
          label: `${ns.name}/${p.name}`,
        })
      }
    }
    for (const b of extraBindings) {
      const key = aiBindingKey(b)
      if (map.has(key)) continue
      map.set(key, { value: key, label: key })
    }
    return [...map.values()]
  }, [extraBindings, namespaces, t])

  return { options, loading, failed, load }
}
