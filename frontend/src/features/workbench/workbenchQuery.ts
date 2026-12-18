/** 工作台 Tab：全部（分页）/ 我的关注（无限滚动 + 拖拽排序）。 */
export type WorkbenchTab = 'all' | 'favorite'

/** 工作台查询状态：URL ?tab= / ?kw= 的解析结果。 */
interface WorkbenchQueryState {
  tab: WorkbenchTab
  keyword: string
}

/** 校验并解析 tab 参数；非法值回退到 localStorage 里的旧偏好（兼容 '1'/'2'）。 */
function parseTab(raw: string | null, savedTab: string | null): WorkbenchTab {
  if (raw === 'favorite' || raw === 'all') return raw
  if (savedTab === 'favorite' || savedTab === '2') return 'favorite'
  return 'all'
}

/**
 * 从地址栏查询串解析工作台初始状态。
 * 优先 URL（可分享/刷新保留）；无 ?tab= 时回退 localStorage 的旧偏好。
 */
export function parseWorkbenchQuery(search: string, savedTab: string | null): WorkbenchQueryState {
  const params = new URLSearchParams(search)
  return {
    tab: parseTab(params.get('tab'), savedTab),
    keyword: params.get('kw') ?? '',
  }
}

/** 写回 URL 的工作台状态：保持对象字段与组件内 state 一一对应。 */
interface WorkbenchUrlState {
  tab: WorkbenchTab
  keyword: string
  page: number
  /** ?open= 水合完成前不重写 open 参数（避免挂载帧把深层链接里的弹窗清掉）。 */
  hydrated: boolean
  /** 已打开的项目详情弹窗 id 列表，写入 ?open=1,2。 */
  openIds: number[]
}

/**
 * 把工作台状态合并进现有查询参数（原地修改并返回）。
 * 默认值不落 URL（tab=all/page=1/无关键词均删除），保持链接简洁；
 * 无关参数（如命令面板或其他页面带入的 query）原样保留。
 */
export function applyWorkbenchQueryParams(
  params: URLSearchParams,
  state: WorkbenchUrlState,
): URLSearchParams {
  if (state.tab === 'favorite') params.set('tab', 'favorite')
  else params.delete('tab')

  const kw = state.keyword.trim()
  if (kw) params.set('kw', kw)
  else params.delete('kw')

  if (state.tab === 'all' && state.page > 1) params.set('page', String(state.page))
  else params.delete('page')

  if (state.hydrated) {
    if (state.openIds.length) params.set('open', state.openIds.join(','))
    else params.delete('open')
  }
  return params
}

/**
 * 由工作台状态生成规范查询串（含前导 `?`，无参数返回空串）。
 * 工作台内部用原生 history.replaceState 写 URL，React Router 不感知原生变更，
 * location.search 会滞后；渲染态、URL 同步与 state 清理统一用本函数从当前状态派生。
 */
export function buildWorkbenchSearch(baseSearch: string, state: WorkbenchUrlState): string {
  const params = new URLSearchParams(baseSearch)
  applyWorkbenchQueryParams(params, state)
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/**
 * 生成分页链接：以当前查询串为底只改 page，保留 ?kw=/?tab=/?open= 等条件，
 * 避免中键新标签/复制链接丢筛选（第 1 页省略 page 参数，保持链接简洁）。
 */
export function workbenchPageHref(search: string, page: number): string {
  const params = new URLSearchParams(search)
  if (page > 1) params.set('page', String(page))
  else params.delete('page')
  const qs = params.toString()
  return qs ? `?${qs}` : '?'
}
