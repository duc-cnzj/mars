import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import marsLogo from '@/assets/marslogo.png'
import { AISparklesIcon } from '@/components/Icons'
import { ThemeSwitcher } from '@/components/ui/ThemeSwitcher'
import { useVersion } from '@/hooks/useVersion'
import { setLocale, type Locale } from '@/i18n'
import { barGradient, type ThemeId } from '@/themes'
import { ClusterStatus } from './ClusterStatus'
import { UserMenu } from './UserMenu'

/**
 * 渐变顶栏（还原旧版 AppHeader 布局）：无侧边栏，
 * 左 logo + "Mars" 字标 + 版本号，右 AI 助手入口 + 集群状态灯 + 主题/语言切换 + 用户下拉。
 */
export function Topbar({
  theme,
  onSelectTheme,
  onOpenAI,
  onOpenShortcuts,
  aiEnabled = true,
}: {
  theme: ThemeId
  onSelectTheme: (t: ThemeId) => void
  /** AI 助手入口：打开服务端对话面板 */
  onOpenAI: () => void
  /** 打开快捷键浮层（`?` 同等入口） */
  onOpenShortcuts: () => void
  /** AI 功能是否启用：明确未启用时隐藏入口，避免点击后才提示配置缺失 */
  aiEnabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  const version = useVersion()
  // 语言从 i18n 当前语言派生（而非本地 state）：命令面板切语言后顶栏按钮同步更新
  const locale: Locale = i18n.language?.startsWith('en') ? 'en' : 'zh-CN'
  // 顶栏右侧工具按钮统一规格：同高（h-8）/同圆角/hover 浅底/统一焦点环，避免各组件割裂
  const toolBtn =
    'flex h-8 items-center gap-1.5 rounded-lg px-2 text-primary-foreground transition-colors hover:bg-primary-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-foreground/40'

  const switchLocale = () => {
    setLocale(locale === 'zh-CN' ? 'en' : 'zh-CN')
  }

  return (
    <header
      className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between px-4 text-primary-foreground shadow-sm sm:px-8 lg:px-10"
      style={
        {
          // 渐变跟随主题主色：所有主题均为浅色，统一主色 → 主色加强色
          background: barGradient,
          // 前景不再强推白色：子组件用 text-primary-foreground 取各主题自带的前景色。
        }
      }
    >
      {/* 左：品牌字标（点击回工作台），logo + dank mono 字体与旧版一致 */}
      <Link to="/" className="flex items-center">
        <img src={marsLogo} alt="Mars" className="h-6 w-6" style={{ marginRight: 10 }} />
        <span
          className="text-[18px] font-semibold"
          style={{ fontFamily: '"dank mono", ui-monospace, monospace' }}
        >
          Mars
        </span>
        {version?.version && (
          <span className="ml-1 -mt-2 text-[10px] text-primary-foreground/70">
            {version.version}
          </span>
        )}
      </Link>

      {/* 右：工具 + 用户 + 状态（集群状态在最右）；min-w-0 防溢出。
          文案类标签统一在 lg 断点展开，窄屏只留图标/键帽/色点，避免中屏拥挤。 */}
      <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
        {/* AI 助手入口：全站唯一入口。星芒图标负责识别，大屏补文字标签降低认知成本；
            AI 未启用时隐藏：入口常驻但点下去才报「请联系管理员」是纯噪音。 */}
        {aiEnabled && (
          <button
            type="button"
            onClick={onOpenAI}
            className={toolBtn}
            title={t('ai.open')}
            aria-label={t('ai.open')}
          >
            {/* 七彩流动星芒：颜色沿星形循环流动，不随顶栏前景色变灰 */}
            <AISparklesIcon className="text-[22px]" />
            <span className="hidden text-[12px] font-medium lg:inline">{t('ai.open')}</span>
          </button>
        )}
        {/* 语言切换：无边框纯文字按钮，位于主题切换左侧；固定最小宽避免中英文字宽跳动 */}
        <button
          type="button"
          onClick={switchLocale}
          className={`${toolBtn} min-w-9 justify-center px-2.5 font-mono text-[12px]`}
          title={t('locale.language')}
        >
          {locale === 'zh-CN' ? t('locale.en') : t('locale.zh')}
        </button>
        <ThemeSwitcher theme={theme} onSelect={onSelectTheme} variant="overlay" />
        {/* 快捷键帮助：直接展示键帽 `?` + 文字标签，窄屏仅留键帽 */}
        <button
          type="button"
          onClick={onOpenShortcuts}
          className={`${toolBtn} gap-1 px-2 text-[12px]`}
          title={t('shortcuts.open')}
          aria-label={t('shortcuts.open')}
        >
          <span
            aria-hidden
            className="flex h-[18px] min-w-[18px] items-center justify-center rounded border border-primary-foreground/30 bg-primary-foreground/10 px-1 font-mono text-[10px] leading-none"
          >
            ?
          </span>
          <span className="hidden lg:inline">{t('shortcuts.title')}</span>
        </button>
        {/* 工具簇与用户区加细分隔线，避免用户头像与工具按钮视觉粘连 */}
        <span aria-hidden className="mx-0.5 hidden h-5 w-px bg-primary-foreground/25 sm:block" />
        <UserMenu />
        <ClusterStatus />
      </div>
    </header>
  )
}
