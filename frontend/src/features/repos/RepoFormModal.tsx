import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/lib/toast'
import * as YAML from 'yaml'
import type { components } from '@/api/schema'
import type { TKey } from '@/i18n/keys'
import { api } from '@/api/client'
import { API } from '@/api/endpoints'
import { CodeEditor, getMode } from '@/components/CodeEditor'
import { Icon } from '@/components/Icons'
import { Tag } from '@/components/ui'
import { Skeleton } from '@/components/ui/shadcn/skeleton'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { SearchableSelect, type SearchableSelectOption } from '@/components/SearchableSelect'
import { useScrollPropagationGuard } from '@/hooks/useScrollPropagationGuard'
import { Switch } from '@/components/ui/shadcn/switch'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/shadcn/popover'
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/components/ui/shadcn/sheet'
import { copyText } from '@/lib/copy'
import { cn } from '@/lib/utils'
import { buildSections, DEFAULT_GROUP } from '@/lib/groupSections'
import { SelectFileType } from './SelectFileType'
import {
  DEFAULT_REQUIRED_TYPES,
  DynamicElement,
  ELEMENT_TYPE_KEYS,
  SELECTIVE_TYPES,
} from './DynamicElement'

type RepoModel = components['schemas']['types.RepoModel']
type GitItem = components['schemas']['git.AllReposResponse_Item']
type BranchOption = components['schemas']['git.Option']
type PipelinePassRule = components['schemas']['mars.PipelinePassRule']
type Element = components['schemas']['mars.Element']
type GroupSetting = components['schemas']['mars.GroupSetting']
type Hibernate = components['schemas']['mars.Hibernate']

/** 元素类型枚举 → i18n 文案键（复用 DynamicElement 的类型下拉，作为副本字段选项说明里的类型标签） */
const ELEMENT_TYPE_LABEL = new Map<string, TKey>(
  ELEMENT_TYPE_KEYS.map((o) => [o.value as string, o.key]),
)

/** 副本字段候选类型判定：与后端 biz.elementSupportsZero 对齐——InputNumber 可承载任意整数，
 *  Switch 的休眠零值是关闭（false），Select/Radio/Number* 走白名单校验故白名单须含 "0"；
 *  其余类型不是副本数，不支持。导出供冒烟断言候选口径（与后端同款规则，防两处漂移） */
export const supportsZero = (el: Element): boolean =>
  el.type === 'ElementTypeInputNumber' ||
  el.type === 'ElementTypeSwitch' ||
  (SELECTIVE_TYPES.has(el.type) && el.selectValues.includes('0'))

interface FormState {
  name: string
  description: string
  needGitRepo: boolean
  /** 仅管理员可见：普通用户不会在新建项目的仓库下拉里看到该仓库 */
  adminOnly: boolean
  gitProjectId: number
  branches: string[]
  pipelinePassRules: PipelinePassRule[]
  localChartPath: string
  configField: string
  configFileType: string
  configFileValues: string
  valuesYaml: string
  elements: Element[]
  groupSettings: GroupSetting[]
  hibernate: Hibernate
}

/** 默认休眠配置：未配置（或首次创建）时的零值——关闭能力、窗口留空由用户填写 */
const DEFAULT_HIBERNATE: Hibernate = { enabled: false, replicaPaths: [], windowNames: [] }

const DEFAULTS: FormState = {
  name: '',
  description: '',
  needGitRepo: true,
  adminOnly: false,
  gitProjectId: 0,
  branches: ['*'],
  pipelinePassRules: [],
  localChartPath: '',
  configField: '',
  configFileType: 'yaml',
  configFileValues: '',
  valuesYaml: '',
  elements: [],
  groupSettings: [],
  hibernate: DEFAULT_HIBERNATE,
}

/** 复用表单行样式 */
const labelCls = 'text-[12px] font-medium text-mute'

/** 未显式归组的元素兜底进默认分区（DEFAULT_GROUP=default）：后端旧数据可能无 group 字段，
    编辑时统一归入兜底组，提交即带 group='default'；展示层由 groupLabel 国际化（基础配置/Default） */
const withDefaultGroup = (els: Element[]) =>
  els.map((el) => (el.group?.trim() ? el : { ...el, group: DEFAULT_GROUP }))

/** 按 'a->b->c' 路径从对象取值（还原旧版 lodash.get 语义，缺失返回 ''） */
function deepGet(obj: unknown, parts: string[]): unknown {
  let cur: unknown = obj
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p]
    } else {
      return ''
    }
  }
  return cur
}

/** 判定 localChartPath 是否为远端 chart 地址："|" 切分 3 段且首段为十进制整数，
    对齐后端 biz.IsRemoteLocalChartPath 语义（"git 项目 ID|分支|chart 目录"）。
    仅远端格式地址触发 chart 模板拉取；本地路径由后端返回空串处理。 */
const isRemoteChartPath = (input: string): boolean => {
  const parts = input.split('|')
  return parts.length === 3 && /^\d+$/.test(parts[0])
}

/**
 * 添加 / 编辑 repo 弹窗：核心字段 + mars.Config 配置。
 * 编辑时从 editItem 回填；git 项目与分支动态拉取。
 */
export function RepoFormModal({
  open,
  editItem,
  onClose,
  onSaved,
}: {
  open: boolean
  editItem?: RepoModel
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation()

  const [form, setForm] = useState<FormState>(DEFAULTS)
  const [projects, setProjects] = useState<GitItem[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [saving, setSaving] = useState(false)
  // 左侧「charts 默认值」：get_chart_values_yaml 拉取的 chart 模板（只读引用，独立于表单值）。
  // 旧版 AddRepoModal 用独立 state 承载它，从不写进表单字段——右侧 values.yaml 是库里保存的配置。
  const [chartDefaults, setChartDefaults] = useState('')
  // values.yaml 自动拉取 loading
  const [valuesLoading, setValuesLoading] = useState(false)
  // 从 valuesYaml + configField 自动推导出的可用全局配置
  const [configFileContent, setConfigFileContent] = useState('')
  const [configDetected, setConfigDetected] = useState(false)
  const [configPopoverOpen, setConfigPopoverOpen] = useState(false)
  // 「已自动识别配置」预览 <pre> 挂滚动传播截断：宿主 Sheet 的滚动锁会吞掉弹层内滚动
  // （详见 useScrollPropagationGuard）
  const bindPreviewScroll = useScrollPropagationGuard<HTMLPreElement>()
  // charts 默认值抽屉开关：默认打开（用户要求默认可见，可收起让表单全宽）
  const [chartsOpen, setChartsOpen] = useState(true)
  // 自定义配置分区的编辑器视图展开态（Record<分区名, 是否展开>）。纯视图状态，与 group_settings
  // 的默认折叠配置彻底解耦：折叠展开只影响编辑时的视觉/排序，不写配置；「默认折叠」开关才写配置。
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  // pipeline 通过规则下拉选项（项目级最近 pipeline 的 stage/job）
  const [pipelineOptions, setPipelineOptions] = useState<{
    stages: string[]
    jobs: string[]
  }>({ stages: [], jobs: [] })
  /** 已填充/已选中的 git 项目 id：识别「用户切换了 git 项目」而非初始回填，切换时清空已选分支与通过规则 */
  const gitSelectionRef = useRef(0)

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  /** 局部更新休眠配置（开关/副本字段/时间窗各自独立改动，避免整体覆盖丢字段） */
  const setHibernate = (patch: Partial<Hibernate>) =>
    setForm((f) => ({ ...f, hibernate: { ...f.hibernate, ...patch } }))

  // 全局休眠时间窗候选（懒拉：仅在打开下拉时拉一次，失败允许下次重试）
  const [windowOptions, setWindowOptions] = useState<SearchableSelectOption[]>([])
  const windowsLoadedRef = useRef(false)
  /** 打开时间窗下拉时懒拉全局时间窗列表（仓库按名称引用全局时间窗，见后台「休眠时间窗」页） */
  const loadHibernateWindows = async () => {
    if (windowsLoadedRef.current) return
    windowsLoadedRef.current = true
    try {
      const { data, error } = await api.GET(API.hibernateWindows)
      if (error) throw new Error(error.message ?? String(error))
      setWindowOptions(
        (data?.items ?? []).map((w) => ({
          value: w.name,
          label: w.name,
          description: `${w.start} → ${w.end}`,
        })),
      )
    } catch (e) {
      windowsLoadedRef.current = false
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  // 自定义配置的具名分区（标题旁「折叠/展开所有组」按钮的候选）。未分组不可折叠、不参与；
  // buildSections 与 DynamicElement 同源，保证按钮的分区列表与渲染完全一致
  const namedSections = useMemo(
    () => buildSections(form.elements, form.groupSettings).filter((s) => s.name !== ''),
    [form.elements, form.groupSettings],
  )
  // 全展开判定：所有具名分区在视图上都展开 → 按钮显示「折叠所有组」，否则显示「展开所有组」（toggle 语义）
  const allOpen =
    namedSections.length > 0 && namedSections.every((s) => openGroups[s.name] ?? true)
  /** 一键折叠/展开所有具名分区：只切视图展开态（openGroups），不写 group_settings 配置。
      折叠后各分区标题紧凑排布，方便拖拽排序（对应 collapseGroupsSortTip 提示） */
  const toggleAllGroups = () => {
    const next: Record<string, boolean> = {}
    namedSections.forEach((s) => {
      next[s.name] = !allOpen
    })
    setOpenGroups(next)
  }

  /** 用 RepoModel 回填表单（marsConfig 可能为 null/缺失，全部可选链兜底） */
  const fillForm = (item: RepoModel) => {
    const c = item.marsConfig
    setForm({
      name: item.name,
      description: item.description,
      needGitRepo: item.needGitRepo,
      adminOnly: item.adminOnly,
      gitProjectId: item.gitProjectId ?? 0,
      // 未配置具体分支（空数组 = 全部）时回填为 '*'，默认「全部」
      branches: c?.branches?.length ? c.branches : ['*'],
      pipelinePassRules: c?.pipelinePassRules ?? [],
      localChartPath: c?.localChartPath ?? '',
      configField: c?.configField ?? '',
      configFileType: c?.configFileType ?? 'yaml',
      configFileValues: c?.configFileValues ?? '',
      valuesYaml: c?.valuesYaml ?? '',
      elements: withDefaultGroup(c?.elements ?? []),
      groupSettings: c?.groupSettings ?? [],
      hibernate: c?.hibernate ?? DEFAULT_HIBERNATE,
    })
  }

  /** 详情补拉只回填配置区（marsConfig 派生字段），不动 name/description/needGitRepo/gitProjectId：
      基础字段列表项已完整，且详情返回前用户可能已在编辑——整体覆盖会丢掉输入 */
  const fillConfig = (item: RepoModel) => {
    const c = item.marsConfig
    // 详情请求返回前用户已切换 git 项目：branches/pipelinePassRules 属于旧项目，
    // 已被分支 effect 清空并重新拉取——这里不能再拿旧项目的配置覆盖回来
    //（分支 effect deps 不含 branches 不会重跑，stale 分支会被保存到错误项目上）
    const projectSwitched = gitSelectionRef.current !== (item.gitProjectId ?? 0)
    setForm((f) => ({
      ...f,
      branches: projectSwitched ? f.branches : c?.branches?.length ? c.branches : ['*'],
      pipelinePassRules: projectSwitched ? f.pipelinePassRules : c?.pipelinePassRules ?? [],
      localChartPath: c?.localChartPath ?? '',
      configField: c?.configField ?? '',
      configFileType: c?.configFileType ?? 'yaml',
      configFileValues: c?.configFileValues ?? '',
      valuesYaml: c?.valuesYaml ?? '',
      elements: withDefaultGroup(c?.elements ?? []),
      groupSettings: c?.groupSettings ?? [],
      hibernate: c?.hibernate ?? DEFAULT_HIBERNATE,
    }))
  }

  // 打开时回填：列表项即时回填（先看到名称/描述，配置缺失也不白屏），
  // 再后台补拉详情拿权威 marsConfig 覆盖（UAT 列表接口实测不携带完整配置，
  // 单靠列表项编辑时配置区全空）。回填前重置为 DEFAULTS，避免残留上次数据。
  useEffect(() => {
    if (!open) return
    setChartDefaults('') // 左侧 chart 模板重置，等待重新拉取
    setOpenGroups({}) // 分区视图展开态重置（默认全展开），独立于 group_settings 配置
    setChartsOpen(true) // charts 默认值抽屉默认展开
    // 时间窗选项每次打开弹窗都重新拉取：本组件常驻挂载（Repos 里 open 受控），不重置则
    // windowsLoadedRef 一旦置真就再不刷新，管理员增删改时间窗后仍显示旧列表、甚至选中已删除的窗
    windowsLoadedRef.current = false
    if (!editItem) {
      setForm(DEFAULTS)
      gitSelectionRef.current = 0
      return
    }
    fillForm(editItem)
    gitSelectionRef.current = editItem.gitProjectId ?? 0
  }, [open, editItem]) // eslint-disable-line react-hooks/exhaustive-deps

  // 后台补拉详情：列表项可能不含 marsConfig，详情响应才是权威配置。
  // 只用 fillConfig 回填配置区，避免覆盖用户已在编辑的基础字段。
  useEffect(() => {
    if (!open || !editItem) return
    let alive = true
    void api
      .GET(API.reposDetail, { params: { path: { id: editItem.id } } })
      .then(({ data, error }) => {
        if (!alive || error || !data) return
        fillConfig(data.item)
      })
      .catch(() => {
        /* 详情拉取失败保持列表已有配置 */
      })
    return () => {
      alive = false
    }
  }, [open, editItem]) // eslint-disable-line react-hooks/exhaustive-deps

  // git 项目下拉数据
  useEffect(() => {
    if (!open) return
    void api
      .GET(API.gitAllRepos)
      .then(({ data }) => {
        if (data) setProjects(data.items)
      })
      .catch(() => {
        /* 仓库列表拉取失败保持空下拉 */
      })
  }, [open])

  // 选中 git 项目后拉取其分支；编辑时切换 git 项目会清空已选分支与通过规则
  useEffect(() => {
    if (!open || !form.gitProjectId) {
      setBranches([])
      return
    }
    if (form.gitProjectId !== gitSelectionRef.current) {
      // git 项目切换（含创建模式；旧实现只对比 editItem.gitProjectId，创建态会残留上个项目的分支）：
      // 清空已选分支与通过规则，它们属于上一个项目
      gitSelectionRef.current = form.gitProjectId
      setForm((f) => ({ ...f, branches: [], pipelinePassRules: [] }))
    }
    void api
      .GET(API.gitBranchOptions, {
        params: { path: { gitProjectId: form.gitProjectId } },
      })
      .then(({ data }) => {
        if (data) setBranches(data.items)
      })
      .catch(() => {
        /* 分支选项拉取失败保持空列表 */
      })
  }, [open, form.gitProjectId])

  // 选中 git 项目后拉取该项目的 stage/job 下拉选项（pipeline 通过规则用）
  useEffect(() => {
    if (!open || !form.gitProjectId) {
      setPipelineOptions({ stages: [], jobs: [] })
      return
    }
    void api
      .GET(API.gitPipelineJobOptions, {
        params: { path: { gitProjectId: form.gitProjectId } },
      })
      .then(({ data }) => {
        if (data)
          setPipelineOptions({ stages: data.stages ?? [], jobs: data.jobs ?? [] })
      })
      .catch(() => {
        /* 编排选项拉取失败保持空列表 */
      })
  }, [open, form.gitProjectId])

  // 左侧「charts 默认值」自动拉取：配置了远端 chart 地址（pid|branch|path）即拉取，与 needGitRepo 无关。
  // 打开弹窗立即拉（不等待），之后 localChartPath 变化走 2s 防抖，避免输入时狂打接口。
  // 用 ref 记录「本次打开是否已首次拉取」：首次 0ms，后续 2000ms。
  // 注意：结果只进 chartDefaults（只读引用），不覆盖表单 valuesYaml——右侧可编辑值来自库里的保存配置。
  const initialValuesFetch = useRef(false)
  useEffect(() => {
    if (!open) {
      initialValuesFetch.current = false
      setValuesLoading(false) // 关闭时复位，避免上次在途请求因 alive 失效而卡住 loading 态
      return
    }
    if (!isRemoteChartPath(form.localChartPath)) {
      setValuesLoading(false) // 地址为空/非远端格式时在途请求被 cleanup 弃用（alive=false），这里兜底复位 loading
      return
    }
    const first = !initialValuesFetch.current
    if (first) initialValuesFetch.current = true
    let alive = true
    const timer = setTimeout(() => {
      setValuesLoading(true)
      api
        .POST(API.gitChartValuesYaml, {
          body: { input: form.localChartPath.trim() },
        })
        .then(({ data, error }) => {
          if (!alive || error || !data) return
          setChartDefaults(data.values)
        })
        .catch(() => {
          /* chart 模板拉取失败保留当前默认值 */
        })
        .finally(() => {
          if (alive) setValuesLoading(false)
        })
    }, first ? 0 : 2000)
    return () => {
      clearTimeout(timer)
      alive = false // 请求在途时 effect 重跑，丢弃过期响应，避免旧数据覆盖新输入
    }
  }, [open, form.localChartPath])

  // 配置自动推导：chartDefaults（拉取的 chart 模板）+ configField 就绪时，防抖 1s 从模板里取
  // configField 指向的全局配置。对齐旧版：从左侧只读模板推导，不读右侧表单值。
  // 序列化跟随 configFileType：json 出 JSON 文本，其余出 YAML —— 否则切换类型后编辑器拿到的是旧格式，
  // 语言/lint 已切到新类型而内容不匹配。
  // 模板过大时跳过推导：yaml 包全量解析极慢（10MB 约 12s），同步解析会卡死主线程几秒。
  const CONFIG_PARSE_LIMIT = 100 * 1024 // 100KB
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      if (form.configField && chartDefaults) {
        if (chartDefaults.length > CONFIG_PARSE_LIMIT) {
          setConfigFileContent('')
          setConfigDetected(false)
          return
        }
        let parsed: unknown
        try {
          parsed = YAML.parse(chartDefaults)
        } catch {
          parsed = undefined
        }
        let data: unknown = deepGet(parsed, form.configField.split('->'))
        if (data && typeof data === 'object') {
          if (Array.isArray(data)) {
            const parts = form.configField.split('->')
            const key = parts[parts.length - 1] ?? ''
            data = { [String(key)]: data }
          }
          if (getMode(form.configFileType) === 'json') {
            setConfigFileContent(JSON.stringify(data, null, 2))
          } else {
            setConfigFileContent(YAML.stringify(data))
          }
        } else if (data) {
          setConfigFileContent(String(data))
        } else {
          setConfigFileContent('')
        }
        setConfigDetected(Boolean(data))
      } else {
        setConfigFileContent('')
        setConfigDetected(false)
      }
    }, 1000)
    return () => clearTimeout(timer)
  }, [open, form.configField, chartDefaults, form.configFileType])

  // 配置被"使用"后或打开时重置推导态
  useEffect(() => {
    if (!open) return
    setConfigFileContent('')
    setConfigDetected(false)
    setConfigPopoverOpen(false)
  }, [open])

  const applyDetectedConfig = () => {
    setForm((f) => ({ ...f, configFileValues: configFileContent }))
    setConfigDetected(false)
    setConfigPopoverOpen(false)
    setConfigFileContent('')
  }

  /** 复制左侧 charts 默认值（拉取的 chart 模板） */
  const copyValues = async () => {
    const ok = await copyText(chartDefaults)
    if (ok) toast.success(t('common.copied'))
    else toast.error(t('common.copyFailed'))
  }

  const projectOptions = useMemo(
    () => [
      { value: '0', label: t('repos.noProject'), description: '' },
      ...projects.map((p) => ({
        value: String(p.id),
        label: p.name,
        description: p.description,
      })),
    ],
    [projects, t],
  )

  /** 分支下拉选项：首项 '*' 固定表示「全部分支」，其余用服务端返回的 label */
  const branchOptions = useMemo(
    () => [
      { value: '*', label: t('repos.allBranches') },
      ...branches
        .filter((b) => b.branch && b.branch !== '*')
        .map((b) => ({ value: b.branch, label: b.label || b.branch })),
    ],
    [branches, t],
  )

  /** pipeline 通过规则的 stage/job 下拉选项（服务端 pipeline_job_options 返回） */
  const stageOptions = useMemo(
    () => pipelineOptions.stages.map((s) => ({ value: s, label: s })),
    [pipelineOptions.stages],
  )
  const jobOptions = useMemo(
    () => pipelineOptions.jobs.map((j) => ({ value: j, label: j })),
    [pipelineOptions.jobs],
  )

  /** 副本字段候选：当前表单已定义的自定义字段路径（取 path 非空者）。
   *  主展示用「字段描述」（描述为空时回退 path），副行 chip 展示「路径 · 类型」——描述便于辨认字段，
   *  路径是提交用的真实键，类型便于挑出能承载休眠零值的字段（提交时再按后端同款规则校验） */
  const replicaPathOptions = useMemo(
    () =>
      form.elements
        .filter((el) => el.path.trim())
        .map((el) => {
          const typeLabel = t(ELEMENT_TYPE_LABEL.get(el.type) ?? 'repos.elementTypeUnknown')
          const desc = el.description.trim()
          return {
            value: el.path,
            label: desc || el.path,
            description: desc ? `${el.path} · ${typeLabel}` : typeLabel,
          }
        }),
    [form.elements, t],
  )

  const updateRule = (i: number, key: 'stageName' | 'jobName', v: string) => {
    setForm((f) => {
      const next = [...f.pipelinePassRules]
      next[i] = { ...next[i], [key]: v }
      return { ...f, pipelinePassRules: next }
    })
  }

  const addRule = () =>
    setForm((f) => ({
      ...f,
      pipelinePassRules: [...f.pipelinePassRules, { stageName: '', jobName: '' }],
    }))

  const removeRule = (i: number) =>
    setForm((f) => ({
      ...f,
      pipelinePassRules: f.pipelinePassRules.filter((_, idx) => idx !== i),
    }))

  /** 归一化分区配置（提交时）：只保留元素仍在引用的分区，已有分区保持 order/collapsed，
      新分区（卡片上输入、还没配过）按元素首次出现顺序追加；顺序连续化，丢弃孤儿配置 */
  const normalizeGroupSettings = (): GroupSetting[] => {
    const used = new Set(
      form.elements.map((el) => el.group?.trim()).filter((g): g is string => Boolean(g)),
    )
    const byName = new Map(
      form.groupSettings.filter((g) => used.has(g.name)).map((g) => [g.name, g]),
    )
    return [...used]
      .map((name, i) => ({
        name,
        order: byName.get(name)?.order ?? i,
        collapsed: byName.get(name)?.collapsed ?? false,
      }))
      .sort((a, b) => a.order - b.order)
      .map((g, i) => ({ ...g, order: i }))
  }

  const buildConfig = () => ({
    configFile: '',
    configFileValues: form.configFileValues,
    configField: form.configField,
    isSimpleEnv: false,
    configFileType: form.configFileType,
    localChartPath: form.localChartPath,
    branches: form.branches,
    pipelinePassRules: form.pipelinePassRules,
    valuesYaml: form.valuesYaml,
    elements: form.elements,
    groupSettings: normalizeGroupSettings(),
    hibernate: form.hibernate,
    displayName: '',
  })

  /** 自定义字段校验：对齐旧版 DynamicElement 的 antd rules */
  const validateElements = (): string | null => {
    for (const el of form.elements) {
      if (!el.path.trim()) return t('repos.elementPathRequired')
      if (!el.type || el.type === 'ElementTypeUnknown')
        return t('repos.elementTypeRequired')
      if (!el.description.trim()) return t('repos.elementDescriptionRequired')
      if (DEFAULT_REQUIRED_TYPES.has(el.type) && el.default === '')
        return t('repos.elementDefaultRequired')
      if (SELECTIVE_TYPES.has(el.type) && el.default !== '' && !el.selectValues.includes(el.default))
        return t('repos.elementDefaultInValues')
    }
    return null
  }

  /** 定时休眠配置校验：对齐后端 biz.ValidateHibernateConfig——启用时要求副本字段非空且
   *  每个都命中已定义元素、类型能承载休眠零值，且已选中一个全局休眠时间窗；禁用时不校验 */
  const validateHibernate = (): string | null => {
    const h = form.hibernate
    if (!h.enabled) return null
    if (h.replicaPaths.length === 0) return t('repos.hibernateReplicaRequired')
    if (h.windowNames.length === 0) return t('repos.hibernateWindowRequired')
    const byPath = new Map(form.elements.map((el) => [el.path, el]))
    for (const p of h.replicaPaths) {
      const el = byPath.get(p)
      if (!el || !supportsZero(el)) return t('repos.hibernateReplicaInvalid', { path: p })
    }
    return null
  }

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(t('repos.nameRequired'))
      return
    }
    if (
      form.needGitRepo &&
      form.pipelinePassRules.some(
        (r) => !r.stageName.trim() || !r.jobName.trim(),
      )
    ) {
      toast.error(t('repos.ruleRequired'))
      return
    }
    const elErr = validateElements()
    if (elErr) {
      toast.error(elErr)
      return
    }
    const hbErr = validateHibernate()
    if (hbErr) {
      toast.error(hbErr)
      return
    }
    setSaving(true)
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      needGitRepo: form.needGitRepo,
      adminOnly: form.adminOnly,
      gitProjectId: form.needGitRepo ? form.gitProjectId || undefined : undefined,
      marsConfig: buildConfig(),
    }
    try {
      if (editItem) {
        const { error } = await api.PUT(API.reposDetail, {
          body: { ...body, id: editItem.id },
          params: { path: { id: editItem.id } },
        })
        if (error) throw new Error(error.message ?? String(error))
        toast.success(t('repos.updateSuccess'))
      } else {
        const { error } = await api.POST(API.repos, { body })
        if (error) throw new Error(error.message ?? String(error))
        toast.success(t('repos.createSuccess'))
      }
      onClose()
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="!w-full !max-w-full p-0">
        <div className="flex h-full flex-col">
          {/* 标题栏：标题 + 取消/保存（还原旧版 Drawer title 栏放主按钮） */}
          <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-4">
            <SheetTitle className="text-[15px]">
              {editItem ? `${t('repos.update')}: ${editItem.name}` : t('repos.add')}
            </SheetTitle>
            <div className="flex items-center gap-2">
              {/* charts 默认值抽屉开关：虚线按钮（次级/浏览语义）+ 图标随状态翻转（开=向左收起 / 关=向右展开） */}
              <Button
                type="button"
                variant="dashed"
                size="sm"
                onClick={() => setChartsOpen((o) => !o)}
                aria-expanded={chartsOpen}
                title={chartsOpen ? t('project.collapse') : t('project.expand')}
                className="gap-1"
              >
                <Icon
                  name={chartsOpen ? 'chevron-left' : 'chevron-right'}
                  className="size-3.5"
                />
                {t('repos.chartsDefaults')}
              </Button>
              <Button variant="outline" size="sm" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button variant="default" size="sm" disabled={saving} onClick={submit}>
                {saving && <Icon name="loader" className="size-4 animate-spin" />}
                {editItem ? t('common.save') : t('repos.create')}
              </Button>
            </div>
          </div>

          {/* 表单 + charts 默认值抽屉：抽屉占用布局空间（与表单同排 flex），展开 3:7、折叠 0:1 */}
          <div className="flex h-full min-h-0 flex-1 gap-4 overflow-hidden p-5">
            {/* charts 默认值抽屉：展开 w-[30%]（与右侧 3:7）、折叠 w-0（0:1）——占用原左栏 div 而非
                浮层覆盖；width 过渡带动表单宽度联动。收起时 invisible（visibility:hidden）：
                w-0+overflow-hidden 裁视觉，visibility:hidden 把它移出 Tab 序与 AT 树——内部
                copy/close 按钮不可再被键盘聚焦（aria-hidden 只护 AT，护不住键盘焦点） */}
            <div
              aria-hidden={!chartsOpen}
              className={cn(
                'flex shrink-0 flex-col overflow-hidden rounded-lg bg-surface transition-[width] duration-300',
                chartsOpen ? 'w-[30%] border border-line' : 'invisible w-0 border-0',
              )}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="flex items-center gap-1.5">
                  <span className="rounded bg-primary-soft px-2 py-0.5 text-[12px] font-medium text-primary">
                    {t('repos.chartsDefaults')}
                  </span>
                  {valuesLoading && <Icon name="loader" className="size-3 animate-spin text-mute" />}
                </span>
                <span className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={copyValues}
                    className="gap-1 text-[12px] hover:text-primary"
                  >
                    <Icon name="copy" className="size-3.5" />
                    {t('common.copy')}
                  </Button>
                  {/* 抽屉收起：让表单全宽（与头部开关等效，就近可关） */}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setChartsOpen(false)}
                    aria-label={t('common.close')}
                    title={t('project.collapse')}
                    className="shrink-0"
                  >
                    <Icon name="close" />
                  </Button>
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {valuesLoading && !chartDefaults ? (
                  // 拉取图表默认值在途：给加载骨架，避免空白暗盒被误认为卡死
                  <div className="space-y-1.5 p-2" aria-busy>
                    {Array.from({ length: 12 }, (_, i) => (
                      <Skeleton
                        key={i}
                        className={`h-3 ${i % 3 === 0 ? 'w-3/4' : i % 3 === 1 ? 'w-1/2' : 'w-2/3'}`}
                      />
                    ))}
                  </div>
                ) : (
                  <CodeEditor
                    value={chartDefaults}
                    onChange={() => {}}
                    readOnly
                    className="h-full [&>.cm-editor]:h-full"
                  />
                )}
              </div>
            </div>

            {/* 表单：flex-1 吃掉抽屉之外的剩余宽度（展开 70% / 折叠 100%），min-w-0 防内容撑破 */}
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>
                {t('repos.appName')} <span className="text-err">*</span>
              </span>
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>{t('repos.appDescription')}</span>
              <Input
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
              />
            </label>
          </div>

          {/* 用 div 而非 label：label 会关联其首个「可标注」后代（Radix Switch 渲染的 <button> 属可标注
              元素），于是点击 label 整行（含开关右侧空白）都会被转发成对开关的激活；改 div 后仅开关本体可切换，
              文本语义改用 Switch 的 aria-label 承担 */}
          <div className="flex items-center gap-3">
            <span className={labelCls}>{t('repos.needGitRepo')}</span>
            <Switch
              checked={form.needGitRepo}
              onCheckedChange={(v) => set('needGitRepo', v)}
              aria-label={t('repos.needGitRepo')}
            />
          </div>

          {/* 仅管理员可见：普通用户的仓库下拉看不到；存量项目不受影响（详情见提示文案） */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              <span className={labelCls}>{t('repos.adminOnly')}</span>
              <Switch
                checked={form.adminOnly}
                onCheckedChange={(v) => set('adminOnly', v)}
                aria-label={t('repos.adminOnly')}
              />
            </div>
            <span className="text-[11px] text-faint">{t('repos.adminOnlyHint')}</span>
          </div>

          {form.needGitRepo && (
            <>
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>{t('repos.gitRepo')}</span>
                  <SearchableSelect
                    value={String(form.gitProjectId)}
                    options={projectOptions}
                    onChange={(v) => set('gitProjectId', Number(v))}
                    placeholder={t('repos.noProject')}
                    searchPlaceholder={t('common.search')}
                    emptyText={t('common.empty')}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>{t('repos.enabledBranches')}</span>
                  {/* 多选：form.branches 即后端 mars.Config.branches（string[]）。'*' 表示全部并默认选中；
                      两者互斥：在「全部」上点具体分支 → 取消 '*' 保留该分支；点 '*' → 清掉具体分支 */}
                  <SearchableSelect
                    multiple
                    creatable
                    value={form.branches}
                    options={branchOptions}
                    onChange={(v) => {
                      const next = Array.isArray(v) ? v : [v]
                      // 之前选中「全部」，现在新增了具体分支 → 取消 '*'，保留该分支
                      if (
                        form.branches.includes('*') &&
                        next.some((b) => b !== '*')
                      ) {
                        set('branches', next.filter((b) => b !== '*'))
                        return
                      }
                      // 选中 '*'（全部）：清掉其它分支
                      if (next.includes('*')) set('branches', ['*'])
                      else set('branches', next)
                    }}
                    placeholder={t('repos.enabledBranches')}
                    searchPlaceholder={t('repos.branchSearchPlaceholder')}
                    emptyText={t('repos.branchSearchEmpty')}
                    limitText={(shown, total) =>
                      t('repos.branchSearchLimit', { shown, total })
                    }
                    createText={(q) => t('repos.branchSearchCreate', { name: q })}
                  />
                </label>
              </div>

              <div className="flex flex-col gap-2">
                <span
                  className={`${labelCls} flex items-center gap-1`}
                  title={t('repos.pipelineRulesTip')}
                >
                  {t('repos.pipelinePassRules')}
                </span>
                {form.pipelinePassRules.length > 0 && (
                  <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 text-[12px] text-mute">
                    <span>{t('repos.stageName')}</span>
                    <span>{t('repos.jobName')}</span>
                    <span />
                  </div>
                )}
                {form.pipelinePassRules.map((r, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[1fr_1fr_auto] items-center gap-2"
                  >
                    <SearchableSelect
                      value={r.stageName}
                      options={stageOptions}
                      creatable
                      onChange={(v) => updateRule(i, 'stageName', v as string)}
                      placeholder={t('repos.stagePlaceholder')}
                      searchPlaceholder={t('common.search')}
                      emptyText={t('common.empty')}
                      createText={(q) => t('repos.stageCreate', { name: q })}
                    />
                    <SearchableSelect
                      value={r.jobName}
                      options={jobOptions}
                      creatable
                      onChange={(v) => updateRule(i, 'jobName', v as string)}
                      placeholder={t('repos.jobPlaceholder')}
                      searchPlaceholder={t('common.search')}
                      emptyText={t('common.empty')}
                      createText={(q) => t('repos.jobCreate', { name: q })}
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => removeRule(i)}
                      aria-label={t('common.delete')}
                    >
                      <Icon name="close" />
                    </Button>
                  </div>
                ))}
                <Button
                  variant="dashed"
                  onClick={addRule}
                >
                  <Icon name="plus" />
                  {t('repos.addRule')}
                </Button>
              </div>
            </>
          )}

          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>{t('repos.chartsPath')}</span>
            <Input
              value={form.localChartPath}
              onChange={(e) => set('localChartPath', e.target.value)}
              placeholder="pid|branch|path"
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className={labelCls} title={t('repos.configFieldTip')}>
                {t('repos.configField')}
              </span>
              <Input
                value={form.configField}
                onChange={(e) => set('configField', e.target.value)}
                placeholder="conf->config"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={labelCls}>{t('repos.configFileType')}</span>
              <SelectFileType
                value={form.configFileType}
                onChange={(v) => set('configFileType', v)}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className={labelCls} title={t('repos.configFileValuesTip')}>
                {t('repos.configFileValues')}
              </span>
              {configDetected && !form.configFileValues && configFileContent && (
                <Popover open={configPopoverOpen} onOpenChange={setConfigPopoverOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="rounded-md border border-primary/40 bg-primary-soft px-2 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/20"
                    >
                      {t('repos.configDetected')} →
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" side="top" className="w-[min(480px,90vw)] p-2">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[12px] font-medium">{t('repos.configDetected')}</span>
                      <Button size="sm" onClick={applyDetectedConfig}>
                        {t('repos.useConfig')}
                      </Button>
                    </div>
                    <pre
                      ref={bindPreviewScroll}
                      className="max-h-56 overflow-auto overscroll-contain rounded-md bg-black/80 p-2 font-mono text-[11px] leading-relaxed text-green-300"
                    >
                      {configFileContent}
                    </pre>
                  </PopoverContent>
                </Popover>
              )}
            </span>
            <CodeEditor
              value={form.configFileValues}
              onChange={(v) => set('configFileValues', v)}
              minHeight="120px"
              maxHeight="500px"
              language={getMode(form.configFileType)}
            />
          </label>

          <div className="flex flex-col gap-2">
            {/* 标题 + 「折叠/展开所有组」按钮：有具名分区才显示；toggle 语义——全折叠时显示「展开所有组」 */}
            <div className="flex items-center gap-2">
              <span className={labelCls} title={t('repos.dynamicElementsTip')}>
                {t('repos.dynamicElements')}
              </span>
              {/* 友好提示：折叠所有组后各分区标题紧凑排布，可拖动标题排序。文字直接显示在标题旁 */}
              {namedSections.length > 0 && (
                <Tag tone="accent" dot={false} className="shrink-0">
                  {t('repos.collapseGroupsSortTip')}
                </Tag>
              )}
              {namedSections.length > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={toggleAllGroups}
                  className="shrink-0"
                >
                  {allOpen
                    ? t('repos.collapseAllGroups')
                    : t('repos.expandAllGroups')}
                </Button>
              )}
              {/* charts 默认值抽屉开关（与标题栏同款虚线按钮）：折叠所有组右侧就近放一个，无需滚回顶部 */}
              <Button
                type="button"
                variant="dashed"
                size="xs"
                onClick={() => setChartsOpen((o) => !o)}
                aria-expanded={chartsOpen}
                title={chartsOpen ? t('project.collapse') : t('project.expand')}
                className="shrink-0 gap-1"
              >
                <Icon
                  name={chartsOpen ? 'chevron-left' : 'chevron-right'}
                  className="size-3"
                />
                {t('repos.chartsDefaults')}
              </Button>
            </div>
            <DynamicElement
              value={form.elements}
              groups={form.groupSettings}
              openGroups={openGroups}
              onChange={(v) => set('elements', v)}
              onGroupsChange={(v) => set('groupSettings', v)}
              onToggleOpen={(name) =>
                setOpenGroups((m) => ({ ...m, [name]: !(m[name] ?? true) }))
              }
            />
          </div>

          {/* 定时休眠：仓库级能力开关 + 副本字段（候选来自上方已定义的自定义配置）+ 休眠时间窗 */}
          <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-3">
            {/* 用 div 而非 label：label 会关联其首个「可标注」后代（Radix Switch 渲染的 <button> 属可标注
                元素），于是点击 label 整行（含开关右侧空白）都会被转发成对开关的激活；改 div 后仅开关本体可切换，
                文本语义改用 Switch 的 aria-label 承担 */}
            <div className="flex items-center gap-2.5">
              <Icon name="moon" className="text-[14px] text-primary" />
              <span className={labelCls} title={t('repos.hibernateTip')}>
                {t('repos.hibernate')}
              </span>
              <Switch
                checked={form.hibernate.enabled}
                onCheckedChange={(v) => setHibernate({ enabled: v })}
                aria-label={t('repos.hibernate')}
              />
            </div>
            {form.hibernate.enabled && (
              <>
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls} title={t('repos.hibernateReplicaPathsTip')}>
                    {t('repos.hibernateReplicaPaths')}
                  </span>
                  <SearchableSelect
                    multiple
                    value={form.hibernate.replicaPaths}
                    options={replicaPathOptions}
                    onChange={(v) =>
                      setHibernate({ replicaPaths: Array.isArray(v) ? v : [v] })
                    }
                    placeholder={t('repos.hibernateReplicaPathsPlaceholder')}
                    searchPlaceholder={t('common.search')}
                    emptyText={
                      replicaPathOptions.length === 0
                        ? t('repos.hibernateReplicaPathsEmpty')
                        : t('common.empty')
                    }
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className={labelCls}>{t('repos.hibernateWindow')}</span>
                  <SearchableSelect
                    multiple
                    value={form.hibernate.windowNames}
                    options={windowOptions}
                    onChange={(v) => setHibernate({ windowNames: Array.isArray(v) ? v : [v] })}
                    onOpenChange={(o) => o && void loadHibernateWindows()}
                    placeholder={t('repos.hibernateWindowPlaceholder')}
                    searchPlaceholder={t('common.search')}
                    emptyText={
                      windowOptions.length === 0
                        ? t('repos.hibernateWindowEmpty')
                        : t('common.empty')
                    }
                  />
                </label>
              </>
            )}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5">
              <span className={labelCls} title={t('repos.valuesYamlTip')}>
                {t('repos.valuesYaml')}
              </span>
              <span className="text-[11px] text-faint">
                {t('repos.valuesYamlAutoComplete')}
              </span>
            </span>
            <CodeEditor
              value={form.valuesYaml}
              onChange={(v) => set('valuesYaml', v)}
              minHeight="200px"
              yamlTemplateCompletion
            />
          </label>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
