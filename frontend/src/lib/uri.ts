/**
 * 安全解码 URI 编码串：非法百分号编码（服务端畸形 Content-Disposition / 损坏的 cookie 值）
 * 退化为原值，避免在渲染期或下载回调里抛 URIError 中断后续逻辑。
 */
export function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
