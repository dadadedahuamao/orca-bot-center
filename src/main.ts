// Trusted worker for Bot Command Center.
// Aggregates local and remote Orca bots, infers live statuses, reads real Orca bot groups & avatars,
// answers panel RPC requests, and keeps the status bar summary in sync.

import { execFile } from 'node:child_process'
import { access, open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { Disposable, JsonValue, OrcaWorkerApi } from 'orca/worker'
import { isCliUnavailable, resolveOrcaCli } from './cli'
import './protocol'
import type {
  BotChatItem,
  BotGroup,
  BotsSnapshot,
  CustomGroupConfig,
  GenerateGroupIconInput,
  GenerateGroupIconOutput,
  GetAvatarChunkInput,
  GetAvatarChunkOutput,
  GetIconApiConfigOutput,
  ListChatsInput,
  ListChatsOutput,
  OpenChatInput,
  OpenChatOutput,
  OpenGroupChatInput,
  OpenGroupChatOutput,
  SaveIconApiConfigInput,
  SaveIconApiConfigOutput
} from './protocol'
import {
  buildLocalCliSvgPrompt,
  DEFAULT_ICON_API_MODEL,
  defaultRunLocalAiCli,
  formatApiEngineLabel,
  formatLocalCliEngineLabel,
  generateIconViaApi,
  ICON_API_TIMEOUT_MS,
  LOCAL_AI_CLI_TIMEOUT_MS,
  normalizeIconApiBaseUrl,
  normalizeIconStyle,
  normalizeStoredIconApiConfig,
  sanitizeCliDiagnosticReason,
  summarizeIconApiConfig,
  svgToSafeDataUrl,
  type LocalAiCliRunner,
  type StoredIconApiConfig
} from './icon-engine'
import {
  buildBotsSnapshot,
  findBotHomeFolderWorkspaceId,
  formatStatusBarSummary,
  isBotGroupProxyChat,
  isGroupMemberProxySessionId,
  normalizeCustomGroups,
  normalizeFolderWorkspaceSelector,
  parseBotChatsJson,
  parseBotRosterJson,
  parseBotRosterText,
  parseDbBotGroups,
  parseMascotId,
  parseWorktreePageJson,
  parseWorktreePsJson,
  type DbBotGroupRow,
  type DbBotGroupSidebarRow,
  type LiveAgentSignal,
  type LocalBotMeta,
  type ParsedDbGroup,
  type RawBotEntry,
  type WorktreeRecord
} from './data'

const execFileAsync = promisify(execFile)

const STORAGE_CUSTOM_GROUPS = 'customGroups'
const STORAGE_ICON_AI_CONFIG = 'groupIconAiConfig'
const STATUS_BAR_ID = 'bot-status-summary'
const DEFAULT_REFRESH_SEC = 30
const CLI_TIMEOUT_MS = 8000
const REMOTE_TIMEOUT_MS = 2000
export const MAX_CUSTOM_AVATAR_BYTES = 2 * 1024 * 1024
export const AVATAR_CHUNK_BYTES = 512 * 1024
const MAX_INLINE_MASCOT_BYTES = 128 * 1024
const MAX_PANEL_POST_BYTES = 220 * 1024
const CLI_UNAVAILABLE = '未找到可用的 Orca CLI，请确认 Orca 安装完整后刷新。'
const READ_FAILED = '读取 Bot 列表失败，请稍后刷新。若问题持续，请重启 Orca。'

export type MascotAssetMap = Map<string, string>

export interface AvatarBufferSource {
  bytes: Uint8Array
  mime: string
  version?: string | null
}

type AvatarRegistryEntry =
  | { kind: 'file'; filePath: string; mime: string; size: number; version: string }
  | { kind: 'buffer'; bytes: Uint8Array; mime: string; size: number; version: string }

export interface WorkerDeps {
  runOrcaCli: (args: string[], timeoutMs?: number) => Promise<string>
  readLocalBotMeta: () => Promise<{ byId: Map<string, LocalBotMeta>; byName: Map<string, LocalBotMeta> }>
  readMascotAssets: (mascotIds: readonly string[]) => Promise<MascotAssetMap>
  readDbBotGroups: () => Promise<ParsedDbGroup[]>
  readAvatarBuffer?: (avatarKey: string) => Promise<AvatarBufferSource | null>
  now: () => number
  enablePolling?: boolean
  remoteTimeoutMs?: number
  /** 切会话/进群聊后是否自动保持右侧栏展开并停留在 Bot 指挥台（真实环境默认开启）。 */
  keepPanelOpenOnSwitch?: boolean
  /** 切会话后保活重试延时序列（毫秒），默认 [120, 450]。 */
  keepPanelOpenDelaysMs?: readonly number[]
  /** 切会话后事件协同保活保护窗口时长（毫秒），默认 1800。 */
  keepPanelOpenWindowMs?: number
  /** 动态覆盖插件 ID（未指定时自动从环境变量或 orca-plugin.json 解析）。 */
  pluginId?: string
  /** 动态覆盖面板 ID（默认 command-center）。 */
  panelId?: string
  /** 可注入的 fetch 实现（用于 API 彩图模式单元测试）。 */
  fetchImpl?: typeof fetch
  /** 可注入的本机 AI CLI 执行器（用于本机矢量模式单元测试）。 */
  runLocalAiCli?: LocalAiCliRunner
  /** 生图 API 超时覆盖（毫秒，默认 30000）。 */
  iconApiTimeoutMs?: number
  /** 本机 AI CLI 超时覆盖（毫秒，默认 45000）。 */
  localAiCliTimeoutMs?: number
}

async function defaultRunOrcaCli(args: string[], timeoutMs = CLI_TIMEOUT_MS): Promise<string> {
  // Resolve before spawning. Never replay a command (especially chats open) on another CLI.
  const executable = await resolveOrcaCli()
  const { stdout } = await execFileAsync(executable, args, {
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env: process.env,
    windowsHide: true
  })
  return stdout
}

function guessImageMime(filePath: string): string | null {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.svg') return 'image/svg+xml'
  if (ext === '.gif') return 'image/gif'
  return null
}

function parseDataUrlBuffer(dataUrl: string): AvatarBufferSource | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/)
  if (!match) return null
  const mime = match[1]
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CUSTOM_AVATAR_BYTES) return null
  return { bytes, mime, version: `inline-${bytes.byteLength}` }
}

async function readImageAsDataUrl(filePath: string, maxBytes = MAX_INLINE_MASCOT_BYTES): Promise<string | null> {
  const mime = guessImageMime(filePath)
  if (!mime) return null
  try {
    const buf = await readFile(filePath)
    if (buf.byteLength === 0 || buf.byteLength > maxBytes) return null
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

interface AvatarFileDescriptor {
  filePath?: string
  inlineDataUrl?: string
  mime: string
  size: number
  version: string
}

async function findCustomBotAvatarDescriptor(botDir: string, avatarSpec?: string): Promise<AvatarFileDescriptor | null> {
  if (avatarSpec && avatarSpec.startsWith('data:image/')) {
    const parsed = parseDataUrlBuffer(avatarSpec)
    if (!parsed) return null
    return {
      inlineDataUrl: avatarSpec,
      mime: parsed.mime,
      size: parsed.bytes.byteLength,
      version: parsed.version || `inline-${parsed.bytes.byteLength}`
    }
  }
  const candidates: string[] = []
  if (avatarSpec && !avatarSpec.startsWith('mascot:')) {
    if (isAbsolute(avatarSpec)) {
      candidates.push(avatarSpec)
    } else if (avatarSpec.startsWith('upload:')) {
      const rel = avatarSpec.slice('upload:'.length).trim()
      if (rel && !rel.includes('..')) candidates.push(join(botDir, rel))
    } else if (!avatarSpec.includes('..')) {
      candidates.push(join(botDir, avatarSpec))
    }
  }
  candidates.push(
    join(botDir, 'avatar.png'),
    join(botDir, 'avatar.webp'),
    join(botDir, 'avatar.jpg'),
    join(botDir, 'avatar.jpeg'),
    join(botDir, 'avatar.svg'),
    join(botDir, 'avatar.gif')
  )
  for (const filePath of candidates) {
    const mime = guessImageMime(filePath)
    if (!mime) continue
    try {
      const info = await stat(filePath)
      if (!info.isFile() || info.size <= 0 || info.size > MAX_CUSTOM_AVATAR_BYTES) continue
      return {
        filePath,
        mime,
        size: info.size,
        version: `${Math.round(info.mtimeMs)}-${info.size}`
      }
    } catch {
      // 忽略不存在或不可读的候选文件
    }
  }
  return null
}

async function defaultReadLocalBotMeta(): Promise<{
  byId: Map<string, LocalBotMeta>
  byName: Map<string, LocalBotMeta>
}> {
  const byId = new Map<string, LocalBotMeta>()
  const byName = new Map<string, LocalBotMeta>()
  const botsDir = join(homedir(), '.orca', 'bots')

  let entries: string[]
  try {
    entries = await readdir(botsDir)
  } catch {
    return { byId, byName }
  }

  await Promise.all(
    entries.map(async (dirName) => {
      const botDir = join(botsDir, dirName)
      const botJsonPath = join(botDir, 'bot.json')
      try {
        const raw = await readFile(botJsonPath, 'utf8')
        const parsed = JSON.parse(raw) as Record<string, unknown>
        const avatar = typeof parsed.avatar === 'string' ? parsed.avatar.trim() : undefined
        const avatarColor = typeof parsed.avatarColor === 'string' ? parsed.avatarColor.trim() : undefined
        const id = typeof parsed.id === 'string' ? parsed.id.trim() : undefined
        const isMascot = Boolean(parseMascotId(avatar))
        const descriptor = !isMascot ? await findCustomBotAvatarDescriptor(botDir, avatar) : null
        const customKey = descriptor ? `custom:${id || dirName}` : undefined
        const meta: LocalBotMeta = {
          id,
          name: typeof parsed.name === 'string' ? parsed.name.trim() : undefined,
          agent: typeof parsed.agent === 'string' ? parsed.agent.trim() : undefined,
          avatar: descriptor?.inlineDataUrl ? 'inline-custom' : avatar,
          avatarColor,
          // 自定义头像默认不内联进快照，仅保留元信息，走 512 KiB 分块 RPC 按需加载
          avatarDataUrl: descriptor?.inlineDataUrl,
          avatarKey: customKey,
          avatarVersion: descriptor?.version,
          avatarFilePath: descriptor?.filePath,
          avatarMime: descriptor?.mime,
          avatarSize: descriptor?.size
        }
        if (meta.id) byId.set(meta.id, meta)
        if (meta.name) byName.set(meta.name, meta)
      } catch {
        // Ignore non-bot directories or unreadable bot.json files.
      }
    })
  )

  return { byId, byName }
}

let cachedMascotAssetsDir: string | null | undefined = undefined
let cachedMascotDirFiles: string[] | null = null
const mascotDataUrlCache = new Map<string, string>()

function getCandidateMascotAssetDirs(): string[] {
  const home = homedir()
  const dirs: string[] = []
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    dirs.push(join(resourcesPath, 'app.asar.unpacked', 'out', 'renderer', 'assets'))
  }
  if (process.platform === 'darwin') {
    dirs.push(
      '/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out/renderer/assets',
      join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'app.asar.unpacked', 'out', 'renderer', 'assets'),
      join(home, 'Downloads', 'Orca 2.app', 'Contents', 'Resources', 'app.asar.unpacked', 'out', 'renderer', 'assets'),
      join(home, 'Downloads', 'Orca.app', 'Contents', 'Resources', 'app.asar.unpacked', 'out', 'renderer', 'assets')
    )
  } else if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    dirs.push(
      join(process.env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'app.asar.unpacked', 'out', 'renderer', 'assets')
    )
  }
  return dirs
}

async function resolveMascotAssetsDir(): Promise<{ dir: string; files: string[] } | null> {
  if (cachedMascotAssetsDir !== undefined) {
    return cachedMascotAssetsDir && cachedMascotDirFiles
      ? { dir: cachedMascotAssetsDir, files: cachedMascotDirFiles }
      : null
  }
  for (const dir of getCandidateMascotAssetDirs()) {
    try {
      const files = await readdir(dir)
      if (files.length > 0) {
        cachedMascotAssetsDir = dir
        cachedMascotDirFiles = files
        return { dir, files }
      }
    } catch {
      // Try next candidate.
    }
  }
  cachedMascotAssetsDir = null
  cachedMascotDirFiles = null
  return null
}

async function defaultReadMascotAssets(mascotIds: readonly string[]): Promise<MascotAssetMap> {
  const result = new Map<string, string>()
  const uniqueIds = Array.from(new Set(mascotIds.filter(Boolean)))
  if (uniqueIds.length === 0) return result

  const missing: string[] = []
  for (const id of uniqueIds) {
    const key = `mascot:${id}`
    const cached = mascotDataUrlCache.get(key)
    if (cached) {
      result.set(key, cached)
    } else {
      missing.push(id)
    }
  }
  if (missing.length === 0) return result

  const resolved = await resolveMascotAssetsDir()
  if (!resolved) return result

  await Promise.all(
    missing.map(async (id) => {
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const webpRe = new RegExp(`^${escaped}-(?!(?:rim|cut)-)[^/]+\\.webp$`, 'i')
      const svgRe = new RegExp(`^${escaped}-[^/]+\\.svg$`, 'i')
      const matched = resolved.files.find((f) => webpRe.test(f)) ?? resolved.files.find((f) => svgRe.test(f))
      if (!matched) return
      const dataUrl = await readImageAsDataUrl(join(resolved.dir, matched))
      if (dataUrl) {
        const key = `mascot:${id}`
        mascotDataUrlCache.set(key, dataUrl)
        result.set(key, dataUrl)
      }
    })
  )

  return result
}

function getCandidateOrchestrationDbPaths(): string[] {
  const home = homedir()
  const paths: string[] = []
  if (process.platform === 'darwin') {
    paths.push(join(home, 'Library', 'Application Support', 'orca', 'orchestration.db'))
  } else if (process.platform === 'win32' && process.env.APPDATA) {
    paths.push(join(process.env.APPDATA, 'orca', 'orchestration.db'))
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config')
    paths.push(join(xdg, 'orca', 'orchestration.db'))
  }
  paths.push(join(home, '.orca', 'orchestration.db'))
  return Array.from(new Set(paths))
}

async function readDbBotGroupsFromSqlite(dbPath: string): Promise<{
  rows: DbBotGroupRow[]
  sidebarRows: DbBotGroupSidebarRow[]
} | null> {
  // 优先使用 Node.js 内置 node:sqlite（零外部依赖，Windows 无需安装 sqlite3.exe）
  try {
    const sqlite = await import('node:sqlite')
    if (sqlite && typeof sqlite.DatabaseSync === 'function') {
      const db = new sqlite.DatabaseSync(dbPath, { readOnly: true })
      try {
        const rawRows = db.prepare('SELECT id, record FROM bot_groups;').all()
        const rows = Array.isArray(rawRows) ? (rawRows as DbBotGroupRow[]) : []
        let sidebarRows: DbBotGroupSidebarRow[] = []
        try {
          const rawSidebar = db.prepare('SELECT group_id, latest FROM bot_group_sidebar;').all()
          if (Array.isArray(rawSidebar)) sidebarRows = rawSidebar as DbBotGroupSidebarRow[]
        } catch {
          // bot_group_sidebar is optional.
        }
        return { rows, sidebarRows }
      } finally {
        db.close()
      }
    }
  } catch {
    // 回退到 sqlite3 CLI
  }

  try {
    const { stdout } = await execFileAsync(
      'sqlite3',
      ['-readonly', '-json', dbPath, 'SELECT id, record FROM bot_groups;'],
      { timeout: 3000, maxBuffer: 2 * 1024 * 1024 }
    )
    const trimmed = stdout.trim()
    if (!trimmed) return null
    const rows = JSON.parse(trimmed) as DbBotGroupRow[]
    if (!Array.isArray(rows)) return null

    let sidebarRows: DbBotGroupSidebarRow[] = []
    try {
      const sidebarRes = await execFileAsync(
        'sqlite3',
        ['-readonly', '-json', dbPath, 'SELECT group_id, latest FROM bot_group_sidebar;'],
        { timeout: 3000, maxBuffer: 2 * 1024 * 1024 }
      )
      const sidebarTrimmed = sidebarRes.stdout.trim()
      if (sidebarTrimmed) {
        const parsedSidebar = JSON.parse(sidebarTrimmed) as DbBotGroupSidebarRow[]
        if (Array.isArray(parsedSidebar)) sidebarRows = parsedSidebar
      }
    } catch {
      // bot_group_sidebar is optional.
    }
    return { rows, sidebarRows }
  } catch {
    return null
  }
}

async function defaultReadDbBotGroups(): Promise<ParsedDbGroup[]> {
  const merged: ParsedDbGroup[] = []
  const seenIds = new Set<string>()

  for (const dbPath of getCandidateOrchestrationDbPaths()) {
    try {
      await access(dbPath)
    } catch {
      continue
    }
    const queried = await readDbBotGroupsFromSqlite(dbPath)
    if (!queried) continue
    for (const group of parseDbBotGroups(queried.rows, queried.sidebarRows)) {
      if (!seenIds.has(group.id)) {
        seenIds.add(group.id)
        merged.push(group)
      }
    }
  }

  return merged
}

const DEFAULT_DEPS: WorkerDeps = {
  runOrcaCli: defaultRunOrcaCli,
  readLocalBotMeta: defaultReadLocalBotMeta,
  readMascotAssets: defaultReadMascotAssets,
  readDbBotGroups: defaultReadDbBotGroups,
  runLocalAiCli: defaultRunLocalAiCli,
  now: () => Date.now(),
  enablePolling: true
}

let activeCleanup: (() => void) | null = null

export function activateWithDeps(orca: OrcaWorkerApi, overrides?: Partial<WorkerDeps>): void {
  if (activeCleanup) {
    activeCleanup()
    activeCleanup = null
  }

  const deps: WorkerDeps = { ...DEFAULT_DEPS, ...overrides }
  const keepPanelOpenEnabled = overrides?.keepPanelOpenOnSwitch ?? (deps.enablePolling !== false)
  const keepPanelOpenDelaysMs = deps.keepPanelOpenDelaysMs ?? [120, 450]
  const keepPanelOpenWindowMs = deps.keepPanelOpenWindowMs ?? 1800
  const disposables: Disposable[] = []
  const liveSignals = new Map<string, LiveAgentSignal>()
  const avatarRegistry = new Map<string, AvatarRegistryEntry>()

  let cachedSnapshot: BotsSnapshot | null = null
  let inFlightSnapshot: Promise<BotsSnapshot> | null = null
  let resolvedPluginId = (deps.pluginId || process.env.ORCA_PLUGIN_ID || 'bot-command-center').trim() || 'bot-command-center'
  let resolvedPanelId = (deps.panelId || 'command-center').trim() || 'command-center'
  let cachedPluginKey = (process.env.ORCA_PLUGIN_KEY || `local.${resolvedPluginId}`).trim()
  let manifestChecked = Boolean(deps.pluginId)
  let panelVisible = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let disposed = false
  let inFlightOpenPanel: Promise<boolean> | null = null
  let lastPanelOpenAttemptOk = false
  let lastPanelOpenAt = 0
  let keepOpenDeadline = 0
  let keepOpenSeq = 0
  const keepOpenTimers = new Set<ReturnType<typeof setTimeout>>()

  function clearKeepOpenTimers(): void {
    for (const timer of keepOpenTimers) {
      clearTimeout(timer)
    }
    keepOpenTimers.clear()
  }

  function scheduleTimer(delayMs: number, fn: () => void): void {
    const timer = setTimeout(() => {
      keepOpenTimers.delete(timer)
      if (!disposed) fn()
    }, Math.max(0, delayMs))
    const timerWithUnref = timer as unknown as { unref?: () => void }
    if (typeof timerWithUnref?.unref === 'function') {
      timerWithUnref.unref()
    }
    keepOpenTimers.add(timer)
  }

  async function ensurePluginIdentity(): Promise<{ pluginId: string; panelId: string }> {
    if (manifestChecked) {
      return { pluginId: resolvedPluginId, panelId: resolvedPanelId }
    }
    manifestChecked = true
    const candidates: string[] = []
    const entryScript = process.argv[1]
    if (entryScript) {
      const dir = dirname(entryScript)
      candidates.push(join(dir, 'orca-plugin.json'), join(dir, '..', 'orca-plugin.json'))
    }
    for (const manifestPath of candidates) {
      try {
        const raw = await readFile(manifestPath, 'utf8')
        const parsed = JSON.parse(raw) as {
          id?: unknown
          contributes?: { panels?: { id?: unknown }[] }
        }
        if (typeof parsed?.id === 'string' && parsed.id.trim()) {
          resolvedPluginId = parsed.id.trim()
          if (!process.env.ORCA_PLUGIN_KEY) {
            cachedPluginKey = `local.${resolvedPluginId}`
          }
        }
        const firstPanelId = parsed?.contributes?.panels?.[0]?.id
        if (typeof firstPanelId === 'string' && firstPanelId.trim()) {
          resolvedPanelId = firstPanelId.trim()
        }
        break
      } catch {
        // 忽略不可读路径，继续回退默认值
      }
    }
    return { pluginId: resolvedPluginId, panelId: resolvedPanelId }
  }

  async function fetchRawBots() {
    let jsonOut
    try {
      jsonOut = await deps.runOrcaCli(['bot', 'list', '--json'])
    } catch (err) {
      const failure = err as { killed?: boolean; code?: string; stdout?: string }
      if (isCliUnavailable(err) || failure?.killed || failure?.code === 'ETIMEDOUT' || failure?.stdout) throw err
    }
    if (jsonOut) {
      const roster = parseBotRosterJson(jsonOut)
      if (roster) return roster
      // A JSON error or invalid structured roster must not turn into an empty text result.
      if (jsonOut.trimStart().startsWith('{')) throw new Error(READ_FAILED)
    }

    // Legacy, read-only fallback. Require a recognizable roster or an explicit empty result.
    const roster = parseBotRosterText(await deps.runOrcaCli(['bot', 'list']))
    if (!roster) throw new Error(READ_FAILED)
    return roster
  }

  // Bound the entire lookup (including a possible larger second page), even if
  // killing the CLI process on timeout does not immediately close its pipes.
  async function fetchRemoteWorktrees(host: string): Promise<WorktreeRecord[] | null> {
    const timeoutMs = deps.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS
    const args = ['worktree', 'ps', '--json', '--environment', host]
    const readPage = async (argv: string[]) => parseWorktreePageJson(await deps.runOrcaCli(argv, timeoutMs), host)
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs)
    })
    try {
      let page = await Promise.race([readPage(args), deadline])
      if (page?.truncated && page.totalCount > page.worktrees.length) {
        page = await Promise.race([readPage([...args, '--limit', String(page.totalCount)]), deadline])
      }
      if (!page) return null
      // An incomplete page cannot prove uniqueness, even for a visible Home.
      return page.truncated ? [] : page.worktrees
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  async function fetchBotsAndRemoteWorktrees(warnings: string[]) {
    let roster
    try {
      roster = await fetchRawBots()
    } catch (err) {
      const rosterError: BotsSnapshot['rosterError'] = isCliUnavailable(err)
        ? { code: 'cli_unavailable', message: CLI_UNAVAILABLE }
        : { code: 'read_failed', message: READ_FAILED }
      warnings.push(rosterError.message)
      return { rawBots: [], remoteWorktrees: [], unreachableHosts: [], rosterError }
    }
    const { bots, unreachableHosts } = roster
    const offline = new Set(unreachableHosts)
    const hosts = new Set<string>()
    for (const bot of bots) {
      if (bot.host === 'local') continue
      if (unreachableHosts.includes(bot.hostLabel)) {
        offline.delete(bot.hostLabel)
        offline.add(bot.host)
      }
      hosts.add(bot.host)
    }
    const pages = await Promise.all(Array.from(hosts, async (host) => {
      if (offline.has(host)) return []
      const rows = await fetchRemoteWorktrees(host)
      if (!rows) offline.add(host)
      return rows ?? []
    }))
    for (const host of offline) warnings.push(`远端节点 ${host} 离线或不可达，请检查连接后刷新。`)
    return { rawBots: bots, remoteWorktrees: pages.flat(), unreachableHosts: [...offline] }
  }

  async function fetchWorktrees(warnings: string[]): Promise<WorktreeRecord[]> {
    try {
      const jsonOut = await deps.runOrcaCli(['worktree', 'ps', '--json'])
      return parseWorktreePsJson(jsonOut, 'local')
    } catch {
      warnings.push('无法读取实时工作区状态，请稍后刷新。')
      return []
    }
  }

  async function fetchHostAgents(): Promise<LiveAgentSignal[]> {
    try {
      const res = await orca.host.call('agents.list')
      const list = Array.isArray(res?.agents) ? res.agents : []
      return list.map((a) => ({
        title: a.title,
        state: a.state,
        receivedAt: a.stateStartedAt
      }))
    } catch {
      return []
    }
  }

  function readWarning(snapshot: BotsSnapshot) {
    if (snapshot.rosterError) {
      const text = snapshot.rosterError.code === 'cli_unavailable' ? '未找到 Orca CLI' : 'Bot 读取失败'
      return { text, tooltip: snapshot.rosterError.message, tone: 'warning' as const }
    }
    if (snapshot.counts.all === 0 && snapshot.unreachableHosts?.length) {
      return { text: '有节点离线', tooltip: '有节点离线或不可达，请检查连接后刷新。', tone: 'warning' as const }
    }
    return null
  }

  async function syncStatusBar(snapshot: BotsSnapshot): Promise<void> {
    const summary = readWarning(snapshot) ?? formatStatusBarSummary(snapshot.counts)
    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ID,
        text: summary.text,
        tone: summary.tone,
        tooltip: summary.tooltip,
        visible: true
      })
    } catch {
      // Status bar may be unavailable in headless or non-desktop environments.
    }
  }

  async function computeSnapshot(force = false): Promise<BotsSnapshot> {
    if (!force && cachedSnapshot && deps.now() - cachedSnapshot.updatedAt < 1200) {
      return cachedSnapshot
    }
    if (inFlightSnapshot) return inFlightSnapshot

    inFlightSnapshot = (async () => {
      const warnings: string[] = []
      const [roster, localMeta, worktrees, hostAgents, dbGroups, storedCustom] = await Promise.all([
        fetchBotsAndRemoteWorktrees(warnings),
        deps.readLocalBotMeta(),
        fetchWorktrees(warnings),
        fetchHostAgents(),
        deps.readDbBotGroups(),
        orca.storage.get(STORAGE_CUSTOM_GROUPS).catch(() => null)
      ])

      const { rawBots, remoteWorktrees, unreachableHosts } = roster
      const customGroups = normalizeCustomGroups(storedCustom)
      const combinedSignals: LiveAgentSignal[] = [...hostAgents, ...liveSignals.values()]

      const mascotIds: string[] = []
      const sanitizedLocalById = new Map<string, LocalBotMeta>()
      const sanitizedLocalByName = new Map<string, LocalBotMeta>()
      const registerMetaAvatar = (meta: LocalBotMeta): LocalBotMeta => {
        if (meta.avatarKey && meta.avatarFilePath && meta.avatarMime && meta.avatarSize) {
          avatarRegistry.set(meta.avatarKey, {
            kind: 'file',
            filePath: meta.avatarFilePath,
            mime: meta.avatarMime,
            size: meta.avatarSize,
            version: meta.avatarVersion || `${meta.avatarSize}`
          })
          return { ...meta, avatarDataUrl: undefined }
        }
        if (meta.avatarKey && meta.avatarDataUrl && meta.avatarDataUrl.startsWith('data:image/')) {
          const parsed = parseDataUrlBuffer(meta.avatarDataUrl)
          if (parsed) {
            avatarRegistry.set(meta.avatarKey, {
              kind: 'buffer',
              bytes: parsed.bytes,
              mime: parsed.mime,
              size: parsed.bytes.byteLength,
              version: meta.avatarVersion || parsed.version || `${parsed.bytes.byteLength}`
            })
            if (parsed.bytes.byteLength > 16 * 1024) {
              return { ...meta, avatarDataUrl: undefined, avatarVersion: meta.avatarVersion || parsed.version || undefined }
            }
          }
        }
        return meta
      }
      for (const [k, v] of localMeta.byId.entries()) sanitizedLocalById.set(k, registerMetaAvatar(v))
      for (const [k, v] of localMeta.byName.entries()) sanitizedLocalByName.set(k, registerMetaAvatar(v))

      for (const raw of rawBots) {
        const meta = sanitizedLocalById.get(raw.id) ?? (raw.host === 'local' ? sanitizedLocalByName.get(raw.name) : undefined)
        const mascotId = parseMascotId(meta?.avatar)
        if (mascotId) mascotIds.push(mascotId)
      }
      const avatarAssets = await deps.readMascotAssets(mascotIds)

      const snapshot = buildBotsSnapshot({
        rawBots,
        localMetaById: sanitizedLocalById,
        localMetaByName: sanitizedLocalByName,
        avatarAssets,
        worktrees: [...worktrees, ...remoteWorktrees],
        unreachableHosts,
        liveSignals: combinedSignals,
        dbGroups,
        customGroups,
        warnings,
        now: deps.now()
      })

      if (roster.rosterError) snapshot.rosterError = roster.rosterError
      cachedSnapshot = snapshot
      await syncStatusBar(snapshot)
      return snapshot
    })()

    try {
      return await inFlightSnapshot
    } finally {
      inFlightSnapshot = null
    }
  }

  async function refreshAndBroadcast(force = true): Promise<BotsSnapshot> {
    const snapshot = await computeSnapshot(force)
    if (!disposed) {
      let postPayload: BotsSnapshot = snapshot
      if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > MAX_PANEL_POST_BYTES) {
        postPayload = { ...snapshot, avatarAssets: {} }
      }
      orca.panels.post('bots.updated', postPayload)
    }
    return snapshot
  }

  function scheduleRefresh(): void {
    if (disposed) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void refreshAndBroadcast(true)
    }, 150)
    const timerWithUnref = debounceTimer as unknown as { unref?: () => void }
    if (typeof timerWithUnref?.unref === 'function') {
      timerWithUnref.unref()
    }
  }

  async function listBotChats(input: ListChatsInput): Promise<ListChatsOutput> {
    const botName = typeof input?.botName === 'string' ? input.botName.trim() : ''
    if (!botName) {
      return { ok: false, chats: [], message: '缺少 Bot 名称。' }
    }
    const args = ['bot', 'chats', '--bot', botName, '--json']
    if (input.includeAll) args.push('--all')
    if (input.host && input.host !== 'local') {
      args.push('--environment', input.host)
    }

    try {
      const out = await deps.runOrcaCli(args)
      const chats: BotChatItem[] = parseBotChatsJson(out)
      return { ok: true, chats }
    } catch (err) {
      return {
        ok: false,
        chats: [],
        message: isCliUnavailable(err) ? CLI_UNAVAILABLE : '读取会话列表失败，请检查节点连接后刷新。'
      }
    }
  }

  function unreachable(host: string, targetType: 'bot' | 'chat'): OpenChatOutput {
    return {
      ok: false, targetType, code: 'remote_host_unreachable',
      message: `远端节点 ${host} 离线或不可达，请检查连接后刷新。`
    }
  }

  async function readRemoteClickRoster(host: string) {
    // Give the normal aggregate a short head start. If another peer stalls,
    // spend only the remainder of the original budget on the selected node.
    const budget = deps.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS
    const firstMs = Math.ceil(budget / 3)
    async function read(limit: number, scopedHost?: string) {
      const args = ['bot', 'list', '--json']
      if (scopedHost) args.push('--environment', scopedHost)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('读取 Bot 名单超时')), limit)
      })
      try {
        const raw = await Promise.race([deps.runOrcaCli(args, limit), timeout])
        const roster = parseBotRosterJson(raw, scopedHost)
        // Only broken JSON can be a partial read. A complete denial is final.
        if (!roster) JSON.parse(raw)
        return roster
      } finally {
        clearTimeout(timer)
      }
    }
    try {
      return await read(firstMs)
    } catch (err) {
      const failure = err as { code?: string | number; killed?: boolean; stdout?: string }
      if (!(err instanceof Error) || budget <= firstMs || failure.stdout) throw err
      const transient = failure.killed || failure.code == null ||
        ['ETIMEDOUT', 'ECONNRESET', 'EAGAIN', 'EPIPE', 'runtime_unavailable'].includes(String(failure.code))
      if (!transient) throw err
      return read(budget - firstMs, host)
    }
  }

  async function openRemoteBot(bot: RawBotEntry, hint?: string): Promise<OpenChatOutput> {
    const rows = await fetchRemoteWorktrees(bot.host)
    if (!rows) return unreachable(bot.host, 'bot')
    const workspaceId = normalizeFolderWorkspaceSelector(findBotHomeFolderWorkspaceId(bot, rows))
    if (!workspaceId) {
      return {
        ok: false, targetType: 'bot', code: 'missing_workspace_id',
        message: `远端节点 ${bot.host} 上的「${bot.name}」缺少可确认的主工作区 ID，请确认已同步后刷新。`
      }
    }
    // Never use an ID supplied by the panel as the destination. A stale card
    // also must not silently follow a replacement workspace with the same name.
    if (hint !== undefined && normalizeFolderWorkspaceSelector(hint) !== workspaceId) {
      return {
        ok: false, targetType: 'bot', code: 'workspace_mismatch',
        message: `「${bot.name}」的工作区 ID 与节点 ${bot.host} 当前记录不符，请刷新后重试。`
      }
    }
    try {
      const result = await orca.host.call('workspace.open', { workspaceId })
      if (result?.opened !== true) throw new Error('桌面端未确认打开工作区')
      scheduleKeepPanelOpen()
      return { ok: true, targetType: 'bot', workspaceId }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return {
        ok: false, targetType: 'bot', workspaceId, code: 'workspace_open_failed',
        message: `无法打开节点 ${bot.host} 上「${bot.name}」的工作区，请确认已同步到本机桌面端。${reason}`
      }
    }
  }

  async function openBotChat(input: OpenChatInput): Promise<OpenChatOutput> {
    const rawTargetType = (input as { targetType?: unknown } | null | undefined)?.targetType
    const rawChatId = typeof input?.chatId === 'string' ? input.chatId.trim() : ''
    if (rawTargetType !== undefined && rawTargetType !== 'bot' && rawTargetType !== 'chat') {
      return {
        ok: false,
        code: 'invalid_target_type',
        message: '无效的目标类型：单 Bot 或历史会话路由仅允许 bot / chat，禁止混入群聊目标。'
      }
    }
    const targetType: 'bot' | 'chat' = rawTargetType ?? (input?.chatId !== undefined ? 'chat' : 'bot')

    const botName = typeof input?.botName === 'string' ? input.botName.trim() : ''
    if (!botName) {
      return { ok: false, targetType, code: 'missing_bot', message: '缺少 Bot 名称。' }
    }

    if (targetType === 'chat' && !rawChatId) {
      return { ok: false, targetType, code: 'no_active_chat', message: '缺少目标会话 ID。' }
    }

    if (rawChatId && isGroupMemberProxySessionId(rawChatId)) {
      return {
        ok: false,
        targetType,
        chatId: rawChatId,
        code: 'group_proxy_session_blocked',
        message: '已拦截打开成员 Bot 的内部群组代理会话，请从 Orca 左侧边栏直接进入对应群聊。'
      }
    }

    if (targetType === 'bot' && input.chatId !== undefined) {
      return { ok: false, targetType, code: 'invalid_target_type', message: '打开指定会话时请使用 chat 目标。' }
    }
    const hostName = input.host === undefined ? 'local' : typeof input.host === 'string' ? input.host.trim() : ''
    if (!hostName || (hostName === 'local' && input.folderWorkspaceId !== undefined)) {
      return { ok: false, targetType, code: 'workspace_mismatch', message: '节点与工作区信息不符，请刷新后重试。' }
    }
    const host = hostName === 'local' ? undefined : hostName
    if (host || input.botId !== undefined) {
      // ps has a Bot name but no UUID in current Orca. Bind the name to a
      // unique live roster entry on this node before resolving its botHome.
      let roster
      try {
        roster = host && targetType === 'bot'
          ? await readRemoteClickRoster(host)
          : parseBotRosterJson(await deps.runOrcaCli(['bot', 'list', '--json'], host ? REMOTE_TIMEOUT_MS : CLI_TIMEOUT_MS))
      } catch {
        roster = null
      }
      if (!roster) {
        return { ok: false, targetType, code: 'open_failed', message: `无法核实节点 ${host ?? '本机'} 的 Bot 列表，请检查连接后刷新。` }
      }
      const matches = roster.bots.filter((b) => b.host === hostName && b.name === botName)
      const bot = matches[0]
      if (host && (roster.unreachableHosts.includes(host) || (bot && roster.unreachableHosts.includes(bot.hostLabel)))) {
        return unreachable(host, targetType)
      }
      if (matches.length !== 1 || (input.botId !== undefined && bot.id !== input.botId)) {
        return {
          ok: false, targetType, code: 'missing_bot',
          message: `无法在${host ? `节点 ${host}` : '本机'}唯一确认「${botName}」的身份，请刷新 Bot 列表后重试。`
        }
      }
      if (host && targetType === 'bot') return openRemoteBot(bot, input.folderWorkspaceId)
    }

    // workspace.open selects a folder, not a chat tab. For a history item
    // require that exact live, non-proxy chat and a positive focus receipt.
    const listed = await listBotChats({ botName, host })
    if (!listed.ok) {
      return { ok: false, targetType, code: 'open_failed', message: listed.message ?? `无法定位「${botName}」的会话。` }
    }
    const eligible = listed.chats.filter((c) => !c.closed && !isBotGroupProxyChat(c))
    const target = targetType === 'chat'
      ? eligible.find((c) => c.id.replace(/^chat:/, '') === rawChatId.replace(/^chat:/, ''))
      : eligible.find((c) => c.home) ?? eligible[0]
    if (!target) {
      return {
        ok: false, targetType, code: 'no_active_chat',
        message: targetType === 'chat'
          ? `未找到「${botName}」的指定会话，可能已关闭，请刷新会话列表。`
          : `「${botName}」暂无可打开的活动会话。`
      }
    }

    const targetChatId = target.id
    const openArgs = ['bot', 'chats', 'open', targetChatId, '--bot', botName, '--focus', '--json']
    if (host) {
      openArgs.push('--environment', host)
    }

    try {
      const openOut = await deps.runOrcaCli(openArgs)
      const parsed = JSON.parse(openOut)
      if (parsed?.ok === false) throw new Error(parsed.error?.message || '请求失败')
      const receipt = parsed?.result ?? parsed
      const focusedId = receipt?.chatId ?? receipt?.chat?.id
      if (receipt?.focused !== true || receipt.opened === false || (focusedId != null &&
        String(focusedId).replace(/^chat:/, '') !== targetChatId.replace(/^chat:/, ''))) {
        return {
          ok: false, targetType, chatId: targetChatId, code: 'focus_failed',
          message: host
            ? `远端节点 ${host} 未确认聚焦「${botName}」的指定会话。请点击 Bot 卡片进入工作区后手动选择。`
            : `本机未确认聚焦「${botName}」的会话，请从左侧边栏打开后重试。`
        }
      }
      if (!host) {
        scheduleKeepPanelOpen()
      }
      return {
        ok: true, targetType, chatId: targetChatId,
        ...(host ? { message: `已在远端节点 ${host} 的 Orca 窗口聚焦指定会话。` } : {})
      }
    } catch (err) {
      return {
        ok: false,
        targetType,
        chatId: targetChatId,
        code: 'open_failed',
        message: isCliUnavailable(err) ? CLI_UNAVAILABLE : '无法打开会话，请确认节点已连接且会话未关闭。'
      }
    }
  }

  async function openBotGroupChat(input: OpenGroupChatInput): Promise<OpenGroupChatOutput> {
    const rawTargetType = (input as { targetType?: unknown } | null | undefined)?.targetType
    if (rawTargetType !== undefined && rawTargetType !== 'group') {
      return {
        ok: false,
        targetType: 'group',
        code: 'invalid_target_type',
        message: '无效的目标类型：群聊路由仅允许 targetType="group"，禁止降级为单 Bot 会话。'
      }
    }

    const rawGroupId = typeof input?.groupId === 'string' ? input.groupId.trim() : ''
    if (!rawGroupId) {
      return { ok: false, targetType: 'group', code: 'missing_group_id', message: '缺少群组 ID。' }
    }

    if (isGroupMemberProxySessionId(rawGroupId)) {
      return {
        ok: false,
        targetType: 'group',
        groupId: rawGroupId,
        code: 'group_proxy_session_blocked',
        message: '拒绝使用成员 Bot 代理会话 ID 冒充共享群聊，请从 Orca 左侧边栏进入群聊。'
      }
    }

    const snapshot = cachedSnapshot ?? (await computeSnapshot(false))
    const allGroups = [...(snapshot.groups ?? []), ...(snapshot.nativeGroups ?? [])]
    // 优先按完整 id 精确匹配，避免自定义分组 id（如 group-1）与原生群聊 rawId（group-1 -> db:group-1）碰撞
    const matchedGroup: BotGroup | undefined =
      allGroups.find((g) => g.id === rawGroupId) ??
      allGroups.find((g) => g.groupId === rawGroupId || `db:${g.groupId ?? ''}` === rawGroupId)
    const groupName = (typeof input.groupName === 'string' && input.groupName.trim()) || matchedGroup?.name || rawGroupId
    const folderWorkspaceId =
      (typeof input.folderWorkspaceId === 'string' && input.folderWorkspaceId.trim()) ||
      matchedGroup?.folderWorkspaceId ||
      undefined
    const workspaceSelector = folderWorkspaceId
      ? folderWorkspaceId.startsWith('folder:')
        ? folderWorkspaceId
        : `folder:${folderWorkspaceId}`
      : undefined

    if (matchedGroup && matchedGroup.source === 'custom') {
      return {
        ok: false,
        targetType: 'group',
        groupId: matchedGroup.id,
        code: 'custom_group_not_chat',
        message: `「${groupName}」是自定义分组，没有对应的 Orca 共享群聊。`
      }
    }

    const resolvedGroupId = matchedGroup?.groupId ?? rawGroupId
    if (!workspaceSelector) {
      return {
        ok: false,
        targetType: 'group',
        groupId: resolvedGroupId,
        code: 'missing_workspace_id',
        message: `无法打开「${groupName}」群聊：缺少关联的群聊工作区 ID（可能是尚未同步到本机的远端群组），请从左侧边栏打开。`
      }
    }

    // Open the real shared Bot Group workspace via the official Host API.
    // Strictly refuse to fall back to any member bot or `bot-group-member-*` proxy session on failure.
    try {
      await orca.host.call('workspace.open', { workspaceId: workspaceSelector })
      scheduleKeepPanelOpen()
      return {
        ok: true,
        targetType: 'group',
        groupId: resolvedGroupId,
        workspaceId: workspaceSelector
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        targetType: 'group',
        groupId: resolvedGroupId,
        workspaceId: workspaceSelector,
        code: 'workspace_open_failed',
        message: `无法打开「${groupName}」群聊（请确认已授予 workspace:write 权限且该群聊工作区已在本机桌面端列出）：${reason}`
      }
    }
  }

  async function restartPolling(): Promise<void> {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!deps.enablePolling || disposed) return

    let intervalSec = DEFAULT_REFRESH_SEC
    try {
      const val = await orca.settings.get('refreshIntervalSec')
      if (typeof val === 'number' && Number.isFinite(val) && val >= 5 && val <= 300) {
        intervalSec = Math.round(val)
      }
    } catch {
      // Use default interval.
    }

    pollTimer = setInterval(() => {
      void refreshAndBroadcast(true)
    }, intervalSec * 1000)
    const timerWithUnref = pollTimer as unknown as { unref?: () => void }
    if (typeof timerWithUnref?.unref === 'function') {
      timerWithUnref.unref()
    }
  }

  async function resolveAvatarRegistryEntry(avatarKey: string): Promise<AvatarRegistryEntry | null> {
    const existing = avatarRegistry.get(avatarKey)
    if (existing) {
      if (existing.kind === 'file') {
        try {
          const info = await stat(existing.filePath)
          if (info.isFile() && info.size > 0) {
            const nextVersion = `${Math.round(info.mtimeMs)}-${info.size}`
            const updated: AvatarRegistryEntry = {
              ...existing,
              size: info.size,
              version: nextVersion
            }
            avatarRegistry.set(avatarKey, updated)
            return updated
          }
        } catch {
          avatarRegistry.delete(avatarKey)
        }
      } else {
        return existing
      }
    }

    if (deps.readAvatarBuffer) {
      const provided = await deps.readAvatarBuffer(avatarKey).catch(() => null)
      if (provided && provided.bytes.byteLength > 0) {
        const entry: AvatarRegistryEntry = {
          kind: 'buffer',
          bytes: provided.bytes,
          mime: provided.mime,
          size: provided.bytes.byteLength,
          version: provided.version || `buf-${provided.bytes.byteLength}`
        }
        avatarRegistry.set(avatarKey, entry)
        return entry
      }
    }

    const inlineAsset = cachedSnapshot?.avatarAssets?.[avatarKey]
    if (inlineAsset) {
      const parsed = parseDataUrlBuffer(inlineAsset)
      if (parsed) {
        const entry: AvatarRegistryEntry = {
          kind: 'buffer',
          bytes: parsed.bytes,
          mime: parsed.mime,
          size: parsed.bytes.byteLength,
          version: parsed.version || `inline-${parsed.bytes.byteLength}`
        }
        avatarRegistry.set(avatarKey, entry)
        return entry
      }
    }

    const mascotId = parseMascotId(avatarKey)
    if (mascotId) {
      const resolved = await resolveMascotAssetsDir()
      if (resolved) {
        const escaped = mascotId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const webpRe = new RegExp(`^${escaped}-(?!(?:rim|cut)-)[^/]+\\.webp$`, 'i')
        const svgRe = new RegExp(`^${escaped}-[^/]+\\.svg$`, 'i')
        const matched = resolved.files.find((f) => webpRe.test(f)) ?? resolved.files.find((f) => svgRe.test(f))
        if (matched) {
          const filePath = join(resolved.dir, matched)
          const mime = guessImageMime(filePath)
          if (mime) {
            try {
              const info = await stat(filePath)
              if (info.isFile() && info.size > 0) {
                const entry: AvatarRegistryEntry = {
                  kind: 'file',
                  filePath,
                  mime,
                  size: info.size,
                  version: `${Math.round(info.mtimeMs)}-${info.size}`
                }
                avatarRegistry.set(avatarKey, entry)
                return entry
              }
            } catch {
              // 忽略读取失败
            }
          }
        }
      }
    }

    return null
  }

  async function getAvatarChunk(input: GetAvatarChunkInput): Promise<GetAvatarChunkOutput> {
    const avatarKey = typeof input?.avatarKey === 'string' ? input.avatarKey.trim() : ''
    if (!avatarKey || (!avatarKey.startsWith('custom:') && !avatarKey.startsWith('mascot:'))) {
      return { ok: false, avatarKey, code: 'invalid_key', message: '无效的头像键。' }
    }

    const entry = await resolveAvatarRegistryEntry(avatarKey)
    if (!entry) {
      return { ok: false, avatarKey, code: 'not_found', message: '未找到对应头像资源。' }
    }
    if (entry.size > MAX_CUSTOM_AVATAR_BYTES) {
      return { ok: false, avatarKey, code: 'too_large', message: '头像文件超过 2 MiB 上限。' }
    }

    const offset = Math.max(0, Math.floor(typeof input?.offset === 'number' && Number.isFinite(input.offset) ? input.offset : 0))
    const reqLen = typeof input?.length === 'number' && Number.isFinite(input.length) ? Math.floor(input.length) : AVATAR_CHUNK_BYTES
    const chunkLen = Math.min(AVATAR_CHUNK_BYTES, Math.max(1024, reqLen))

    if (offset >= entry.size) {
      return {
        ok: true,
        avatarKey,
        mime: entry.mime,
        chunkBase64: '',
        offset,
        nextOffset: entry.size,
        totalBytes: entry.size,
        done: true,
        version: entry.version
      }
    }

    const bytesToRead = Math.min(chunkLen, entry.size - offset)
    try {
      let chunkBase64 = ''
      if (entry.kind === 'buffer') {
        const slice = entry.bytes.subarray(offset, offset + bytesToRead)
        chunkBase64 = Buffer.from(slice).toString('base64')
      } else {
        const handle = await open(entry.filePath, 'r')
        try {
          const buf = new Uint8Array(bytesToRead)
          const { bytesRead } = await handle.read(buf, 0, bytesToRead, offset)
          const actual = buf.subarray(0, bytesRead)
          chunkBase64 = Buffer.from(actual).toString('base64')
        } finally {
          await handle.close()
        }
      }
      const nextOffset = offset + bytesToRead
      return {
        ok: true,
        avatarKey,
        mime: entry.mime,
        chunkBase64,
        offset,
        nextOffset,
        totalBytes: entry.size,
        done: nextOffset >= entry.size,
        version: entry.version
      }
    } catch {
      return { ok: false, avatarKey, code: 'read_failed', message: '读取头像分块失败。' }
    }
  }

  // Register panel RPC handlers
  disposables.push(
    orca.panels.handle('bots.snapshot', async (input) => {
      return computeSnapshot(Boolean(input?.force))
    })
  )

  disposables.push(
    orca.panels.handle('bots.getAvatarChunk', async (input) => {
      return getAvatarChunk(input)
    })
  )

  disposables.push(
    orca.panels.handle('bots.listChats', async (input) => {
      return listBotChats(input)
    })
  )

  disposables.push(
    orca.panels.handle('bots.openChat', async (input) => {
      return openBotChat(input)
    })
  )

  disposables.push(
    orca.panels.handle('bots.openGroupChat', async (input) => {
      return openBotGroupChat(input)
    })
  )

  async function readStoredIconApiConfig(): Promise<StoredIconApiConfig> {
    const raw = await orca.storage.get(STORAGE_ICON_AI_CONFIG).catch(() => null)
    return normalizeStoredIconApiConfig(raw)
  }

  async function getIconApiConfig(): Promise<GetIconApiConfigOutput> {
    const stored = await readStoredIconApiConfig()
    return {
      ok: true,
      config: summarizeIconApiConfig(stored)
    }
  }

  async function saveIconApiConfig(input: SaveIconApiConfigInput): Promise<SaveIconApiConfigOutput> {
    const prev = await readStoredIconApiConfig()
    const nextBaseUrl = input?.baseUrl !== undefined
      ? normalizeIconApiBaseUrl(input.baseUrl)
      : prev.baseUrl
    if (!nextBaseUrl) {
      return {
        ok: false,
        config: summarizeIconApiConfig(prev),
        message: 'API Base URL 格式无效，请填写以 http:// 或 https:// 开头的地址。'
      }
    }

    const nextModel =
      typeof input?.model === 'string' && input.model.trim()
        ? input.model.trim().slice(0, 120)
        : prev.model || DEFAULT_ICON_API_MODEL

    let nextApiKey = prev.apiKey
    if (input?.clearApiKey) {
      nextApiKey = ''
    } else if (typeof input?.apiKey === 'string' && input.apiKey.trim()) {
      nextApiKey = input.apiKey.trim()
    }

    const wantApi = input?.mode === 'api' || (input?.mode === undefined && Boolean(nextApiKey))
    const enabled = Boolean(wantApi && nextApiKey)
    const nextConfig: StoredIconApiConfig = {
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      model: nextModel,
      enabled
    }

    await orca.storage.set(STORAGE_ICON_AI_CONFIG, nextConfig as unknown as JsonValue)
    const summary = summarizeIconApiConfig(nextConfig)
    if (wantApi && !nextApiKey) {
      return {
        ok: true,
        config: summary,
        message: '未填写 API Key，已自动使用本机 AI 矢量模式（免配置）。'
      }
    }
    return {
      ok: true,
      config: summary,
      message: summary.mode === 'api' ? '已保存并启用 API 彩图生图模式' : '已切回本机 AI 矢量模式（免配置）'
    }
  }

  async function generateGroupIcon(
    input: GenerateGroupIconInput,
    signal?: AbortSignal
  ): Promise<GenerateGroupIconOutput> {
    const prompt = typeof input?.prompt === 'string' ? input.prompt.trim().slice(0, 300) : ''
    const groupName = typeof input?.groupName === 'string' ? input.groupName.trim().slice(0, 48) : ''
    const style = normalizeIconStyle(input?.style)
    const seed = typeof input?.seed === 'number' && Number.isFinite(input.seed) ? Math.max(0, Math.floor(input.seed)) : 0
    const effectivePrompt = prompt || groupName || '智能协作徽章'

    const stored = await readStoredIconApiConfig()
    if (stored.enabled && stored.apiKey) {
      const apiRes = await generateIconViaApi({
        config: stored,
        prompt: effectivePrompt,
        groupName,
        style,
        seed,
        fetchImpl: deps.fetchImpl,
        timeoutMs: deps.iconApiTimeoutMs ?? ICON_API_TIMEOUT_MS,
        signal
      })
      if (!apiRes.ok) {
        return {
          ok: false,
          mode: 'api',
          message: apiRes.message
        }
      }
      return {
        ok: true,
        mode: 'api',
        engineSource: 'api',
        engineProvider: apiRes.model,
        engineLabel: formatApiEngineLabel(apiRes.model),
        dataUrl: apiRes.dataUrl
      }
    }

    // 模式 B：真实调用本机 AI CLI（codex / gemini / claude，默认超时 45s），严禁拿假模板冒充成功
    const cliRunner = deps.runLocalAiCli
    if (!cliRunner) {
      return {
        ok: false,
        mode: 'vector',
        message: '本机 AI 引擎调用失败（未配置本机 AI 执行器），请重试或配置生图 API Key'
      }
    }

    let failureReason = ''
    try {
      const cliPrompt = buildLocalCliSvgPrompt(effectivePrompt, style, groupName, seed)
      const cliOut = await cliRunner(cliPrompt, deps.localAiCliTimeoutMs ?? LOCAL_AI_CLI_TIMEOUT_MS, signal)
      if (cliOut && cliOut.ok !== false && typeof cliOut.svg === 'string') {
        const safeDataUrl = svgToSafeDataUrl(cliOut.svg)
        if (safeDataUrl) {
          return {
            ok: true,
            mode: 'vector',
            engineSource: 'cli',
            engineProvider: cliOut.cli,
            engineLabel: formatLocalCliEngineLabel(cliOut.cli),
            dataUrl: safeDataUrl
          }
        }
        failureReason = 'AI 输出未通过 SVG 安全校验或体积超限'
      } else if (cliOut && cliOut.ok === false && typeof cliOut.reason === 'string' && cliOut.reason.trim()) {
        failureReason = cliOut.reason
      } else {
        failureReason = '所有本机 AI CLI（codex / gemini / claude）均未返回有效 SVG'
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '')
      failureReason = msg || '本机 AI CLI 执行异常'
    }

    const safeReason = sanitizeCliDiagnosticReason(failureReason)
    return {
      ok: false,
      mode: 'vector',
      message: `本机 AI 引擎调用失败（${safeReason}），请重试或配置生图 API Key`
    }
  }

  disposables.push(
    orca.panels.handle('bots.saveCustomGroups', async (input) => {
      const normalized: CustomGroupConfig[] = normalizeCustomGroups(input?.groups)
      await orca.storage.set(STORAGE_CUSTOM_GROUPS, normalized as unknown as JsonValue)
      const snapshot = await refreshAndBroadcast(true)
      return { ok: true, snapshot }
    })
  )

  disposables.push(
    orca.panels.handle('bots.getIconApiConfig', async () => {
      return getIconApiConfig()
    })
  )

  disposables.push(
    orca.panels.handle('bots.saveIconApiConfig', async (input) => {
      return saveIconApiConfig(input || {})
    })
  )

  disposables.push(
    orca.panels.handle('bots.generateGroupIcon', async (input, context) => {
      return generateGroupIcon(input || { prompt: '' }, context?.signal)
    })
  )

  disposables.push(
    orca.panels.handle('bots.panelVisibility', async (input) => {
      const nextVisible = Boolean(input?.visible)
      panelVisible = nextVisible
      if (!nextVisible && keepPanelOpenEnabled && keepOpenDeadline > deps.now()) {
        const seq = keepOpenSeq
        scheduleTimer(60, () => {
          if (seq !== keepOpenSeq || keepOpenDeadline <= deps.now()) return
          void openCommandCenterPanel()
        })
      }
      return { ok: true as const }
    })
  )

  async function openCommandCenterPanel(): Promise<boolean> {
    if (disposed) return false
    if (inFlightOpenPanel) return inFlightOpenPanel

    inFlightOpenPanel = (async () => {
      const { pluginId, panelId } = await ensurePluginIdentity()
      const tryOpen = async (pluginKey: string): Promise<boolean> => {
        try {
          const out = await deps.runOrcaCli(['plugin', 'open', pluginKey, '--panel', panelId, '--json'], 3000)
          const parsed = JSON.parse(out) as { ok?: boolean }
          return parsed?.ok === true
        } catch {
          return false
        }
      }

      if (await tryOpen(cachedPluginKey)) {
        panelVisible = true
        lastPanelOpenAttemptOk = true
        lastPanelOpenAt = deps.now()
        return true
      }

      // 动态查找已安装的对应插件键（兼容 local.<id> 及任意发布者前缀 <publisher>.<id>）
      try {
        const listOut = await deps.runOrcaCli(['plugin', 'list', '--json'], 3000)
        const parsed = JSON.parse(listOut) as {
          ok?: boolean
          result?: { plugins?: { pluginKey?: string; id?: string }[] }
        }
        const suffix = `.${pluginId}`
        const matched = parsed?.result?.plugins?.find(
          (p) =>
            typeof p?.pluginKey === 'string' &&
            p.pluginKey !== cachedPluginKey &&
            (p.pluginKey.endsWith(suffix) || p.pluginKey === pluginId || p.id === pluginId)
        )
        if (matched?.pluginKey) {
          cachedPluginKey = matched.pluginKey
          if (await tryOpen(cachedPluginKey)) {
            panelVisible = true
            lastPanelOpenAttemptOk = true
            lastPanelOpenAt = deps.now()
            return true
          }
        }
      } catch {
        // 无桌面窗口或测试环境静默忽略
      }
      lastPanelOpenAttemptOk = false
      return false
    })()

    try {
      return await inFlightOpenPanel
    } finally {
      inFlightOpenPanel = null
    }
  }

  /**
   * 切换 Bot 会话 / 进群聊 / 历史会话后，自动保持右侧栏展开并停留在 Bot 指挥台面板。
   * 采用首轮轻延时 + 二次兜底 + 保护窗口内事件协同，兼顾防竞态与防闪烁。
   */
  function scheduleKeepPanelOpen(): void {
    if (!keepPanelOpenEnabled || disposed) return
    clearKeepOpenTimers()
    keepOpenSeq += 1
    const seq = keepOpenSeq
    keepOpenDeadline = deps.now() + keepPanelOpenWindowMs
    lastPanelOpenAttemptOk = false

    keepPanelOpenDelaysMs.forEach((delayMs, index) => {
      scheduleTimer(delayMs, () => {
        if (seq !== keepOpenSeq) return
        if (index === 0 || !panelVisible || !lastPanelOpenAttemptOk) {
          void openCommandCenterPanel()
        }
      })
    })
  }

  async function hideRightSidebar(): Promise<boolean> {
    // 用户主动点击状态栏收起时，立刻终止切会话保活保护窗口，不抢用户控制权
    keepOpenDeadline = 0
    keepOpenSeq += 1
    clearKeepOpenTimers()
    try {
      const res = await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
      if (res?.ran === true) {
        panelVisible = false
        return true
      }
    } catch {
      // 无桌面窗口或权限不足时忽略
    }
    return false
  }

  // Register commands
  disposables.push(
    orca.commands.register('bot-command-center.refresh', async () => {
      if (panelVisible) {
        const hidden = await hideRightSidebar()
        if (hidden) return '已收起 Bot 指挥台'
      }
      const [, snapshot] = await Promise.all([
        openCommandCenterPanel(),
        refreshAndBroadcast(true)
      ])
      const warning = readWarning(snapshot)
      if (warning) return warning.tooltip
      return `已刷新 Bot 指挥台：共 ${snapshot.counts.all} 个 Bot（${snapshot.counts.waiting} 等你处理，${snapshot.counts.working} 工作中）`
    })
  )

  // Subscribe to Orca events
  disposables.push(
    orca.events.on('agent.status.changed', (payload) => {
      liveSignals.set(payload.paneKey, {
        paneKey: payload.paneKey,
        workspaceId: payload.workspaceId,
        title: payload.title,
        state: payload.state,
        receivedAt: payload.receivedAt
      })
      scheduleRefresh()
    })
  )

  disposables.push(
    orca.events.on('workspace.changed', () => {
      scheduleRefresh()
      if (keepPanelOpenEnabled && keepOpenDeadline > deps.now()) {
        const seq = keepOpenSeq
        if (!panelVisible || deps.now() - lastPanelOpenAt > 150) {
          scheduleTimer(80, () => {
            if (seq !== keepOpenSeq || keepOpenDeadline <= deps.now()) return
            void openCommandCenterPanel()
          })
        }
      }
    })
  )

  // React to settings & storage changes
  disposables.push(
    orca.settings.onDidChange(({ key }) => {
      if (key === 'refreshIntervalSec') {
        void restartPolling()
      }
    })
  )

  disposables.push(
    orca.storage.onDidChange(({ key }) => {
      if (key === STORAGE_CUSTOM_GROUPS) {
        scheduleRefresh()
      }
    })
  )

  activeCleanup = () => {
    disposed = true
    keepOpenDeadline = 0
    keepOpenSeq += 1
    clearKeepOpenTimers()
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    for (const d of disposables) {
      try {
        d.dispose()
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  // Initial background warmup & polling setup
  if (deps.enablePolling) {
    void computeSnapshot(true)
    void restartPolling()
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  activateWithDeps(orca)
}

export function deactivate(): void {
  if (activeCleanup) {
    activeCleanup()
    activeCleanup = null
  }
}
