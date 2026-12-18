/** 跨实例共享的 z-index 计数器：从 shadcn 的 z-50 之上开始累加，实现可拖拽弹窗置顶。
 *  计数器在模块级持有，全局唯一；弹窗/浮层每次打开/置顶分配一次。 */
let zCounter = 51

/** 分配下一个 z-index。供可拖拽弹窗及需盖过它们的浮层（如强杀确认框）使用 */
export function nextZIndex() {
  return ++zCounter
}

/** 全局命令面板（⌘K）固定最高层：压过可拖拽弹窗（51+ 累加）与既有固定高位浮层
 *  （用户菜单 9998 / 主题切换 9999 / confetti 9999 / 打赏卡 10000），
 *  保证任意弹窗打开时 ⌘K 都能可见可交互。 */
export const COMMAND_PALETTE_Z = 10001
