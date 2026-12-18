/**
 * 页面搜索框注册表：AppLayout 的单一全局快捷键分发器通过它把 `/` 聚焦到当前页搜索框。
 *
 * 多个 SearchInput 同时挂载时（工作台搜索 + 项目弹窗内拓扑搜索），后挂载者优先；
 * 弹窗打开时只聚焦弹窗内的搜索框，避免 `/` 穿透到弹窗背后的页面搜索。
 */
const registered: HTMLInputElement[] = []

/** 注册页面搜索框，返回注销函数（组件卸载时清理）。 */
export function registerPageSearch(el: HTMLInputElement): () => void {
  registered.push(el)
  return () => {
    const idx = registered.indexOf(el)
    if (idx >= 0) registered.splice(idx, 1)
  }
}

/** 聚焦当前页可用的搜索框：有弹窗时只取弹窗内搜索，否则回退页面搜索；成功返回 true。 */
export function focusPageSearch(): boolean {
  const dialogOpen =
    typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? !!document.querySelector('[role="dialog"]')
      : false
  for (let i = registered.length - 1; i >= 0; i--) {
    const el = registered[i]
    if (el.offsetParent === null) continue
    const inDialog = !!el.closest?.('[role="dialog"]')
    if (dialogOpen && !inDialog) continue
    el.focus()
    el.select()
    return true
  }
  return false
}

/** 清空注册表（仅冒烟测试用，避免用例间串扰）。 */
export function resetPageSearchRegistry(): void {
  registered.length = 0
}
