// Pure data parsing, status inference, and two-tier grouping logic.
// Kept free of Node I/O so it is fast, deterministic, and directly testable.

import type {
  BotChatItem,
  BotGroup,
  BotGroupMemberSession,
  BotItem,
  BotStatus,
  BotsSnapshot,
  CustomGroupConfig,
  HostNodeInfo,
  StatusCounts
} from './protocol'
import { sanitizeCustomGroupIconForStorage } from './icon-engine'

export interface RawBotEntry {
  id: string
  name: string
  agent: string
  paused: boolean
  specialty: string
  host: string
  hostLabel: string
  chatsCount: number
  hasHomeChat: boolean
}

export interface LocalBotMeta {
  id?: string
  name?: string
  agent?: string
  avatar?: string
  avatarColor?: string
  avatarDataUrl?: string
  avatarKey?: string
  avatarVersion?: string
  avatarFilePath?: string
  avatarMime?: string
  avatarSize?: number
}

export interface WorktreeAgentRecord {
  paneKey?: string | null
  parentPaneKey?: string | null
  sessionId?: string | null
  state?: string | null
  mainAgent?: { state?: string | null } | null
  conversationName?: string | null
  activity?: { status?: string | null; title?: string | null; childOf?: string | null } | null
  updatedAt?: number | null
}

export interface WorktreeRecord {
  // The CLI invocation is scoped to this environment. A paired server reports
  // its own folders with hostId "local", just like the desktop does.
  sourceHost?: string
  workspaceKind?: string | null
  worktreeId?: string
  folderWorkspaceId?: string | null
  bot?: string | null
  botId?: string | null
  botHome?: boolean
  isArchived?: boolean
  hostId?: string | null
  environment?: { id?: string | null; name?: string | null } | null
  address?: { environment?: string; worktree?: string } | null
  addressUnavailable?: string | null
  status?: string | null
  unread?: boolean
  lastActivityAt?: number | null
  agents?: WorktreeAgentRecord[]
}

export interface LiveAgentSignal {
  paneKey?: string | null
  title?: string | null
  workspaceId?: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
  receivedAt?: number
}

export interface DbBotGroupRow {
  id: string
  record: string
}

export interface DbBotGroupSidebarRow {
  group_id: string
  latest: string | null
}

export interface ParsedDbGroup {
  id: string
  rawId: string
  name: string
  icon: string
  host: string
  folder: string | null
  folderWorkspaceId: string | null
  memberKeys: string[]
  memberSessions: BotGroupMemberSession[]
  latestPreview: string | null
  latestAuthor: string | null
  lastActivityAt: number | null
}

const AVATAR_PALETTE = [
  'rgba(91, 140, 255, 0.20)',
  'rgba(245, 158, 11, 0.20)',
  'rgba(34, 197, 94, 0.18)',
  'rgba(168, 85, 247, 0.20)',
  'rgba(56, 189, 248, 0.18)',
  'rgba(236, 72, 153, 0.18)',
  'rgba(99, 102, 241, 0.22)',
  'rgba(20, 184, 166, 0.18)'
]

const FALLBACK_EMOJIS = ['🤖', '⚡', '🧭', '✨', '📡', '🛠️', '🧠', '🚀', '💬', '🎨']

function hashString(input: string): number {
  let h = 0
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0
  }
  return h
}

export const DEFAULT_MASCOT_BG_COLOR = '#b3dbf4'

export const GROUP_MEMBER_PROXY_SESSION_PREFIX = 'bot-group-member-'

export function isGroupMemberProxySessionId(sessionId: string | null | undefined): boolean {
  return typeof sessionId === 'string' && sessionId.trim().replace(/^chat:/, '').startsWith(GROUP_MEMBER_PROXY_SESSION_PREFIX)
}

export function isGroupProxyPrompt(text: string | null | undefined): boolean {
  return typeof text === 'string' && /^You are responding in the shared group\s+"/i.test(text.trim())
}

export function isBotGroupProxyChat(chat: { id?: string | null; lastAsked?: string | null } | null | undefined): boolean {
  if (!chat) return false
  return isGroupMemberProxySessionId(chat.id) || isGroupProxyPrompt(chat.lastAsked)
}

export function parseMascotId(avatar: string | null | undefined): string | null {
  if (!avatar || typeof avatar !== 'string') return null
  const match = avatar.trim().match(/^mascot:([A-Za-z0-9_-]+)$/)
  return match ? match[1] : null
}

export function isHexColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())
}

export function deriveBotVisual(name: string, avatar: string | null, specialty: string): { emoji: string; accentColor: string } {
  const text = `${name} ${specialty}`.toLowerCase()
  let emoji = ''

  if (/设计|design|原型|ui|ux/.test(text)) emoji = '🎨'
  else if (/开发|dev|代码|工程|code/.test(text)) emoji = '⚡'
  else if (/视频|采集|剪辑|影视/.test(text)) emoji = '📹'
  else if (/精读|阅读|文章|书籍/.test(text)) emoji = '📖'
  else if (/开源|github|周榜/.test(text)) emoji = '🚀'
  else if (/降噪|音频|播客/.test(text)) emoji = '🔇'
  else if (/微信|群聊|聊天|社群/.test(text)) emoji = '💬'
  else if (/宠物|学习|英语/.test(text)) emoji = '🐾'
  else if (/热点|追踪|资讯|雷达|新闻/.test(text)) emoji = '📡'
  else if (/插件|plugin/.test(text)) emoji = '✨'
  else if (/人生|规划|战略/.test(text)) emoji = '🧭'
  else if (/内容|爆款|ip|写作/.test(text)) emoji = '✍️'
  else if (/发布|运营/.test(text)) emoji = '📣'
  else if (/实验|测试|test/.test(text)) emoji = '🧪'
  else {
    emoji = FALLBACK_EMOJIS[hashString(avatar || name) % FALLBACK_EMOJIS.length]
  }

  const accentColor = AVATAR_PALETTE[hashString(name || avatar || 'bot') % AVATAR_PALETTE.length]
  return { emoji, accentColor }
}

export function buildMemberKey(host: string | null | undefined, id: string): string {
  const normalizedHost = typeof host === 'string' && host.trim() ? host.trim() : 'local'
  return `${normalizedHost}::${id}`
}

function matchRoleFromText(text: string): string {
  const t = text.toLowerCase()
  if (/总管|统筹|调度|主管|ceo|总监/.test(t)) return '总管'
  if (/测试|qa|回归|自动化测试|质量/.test(t)) return '测试'
  if (/产品|需求|pm|prd/.test(t)) return '产品'
  if (/设计|ui|ux|原型|视觉/.test(t)) return '设计'
  if (/架构|tech\s*lead|评审/.test(t)) return '架构'
  if (/运维|devops|部署|监控|k8s|docker/.test(t)) return '运维'
  if (/后端|backend|服务端|接口|java|go|python/.test(t)) return '后端'
  if (/前端|frontend|vue|react|页面/.test(t)) return '前端'
  if (/数据|算法|分析|bi/.test(t)) return '数据'
  if (/音频|视频|剪辑|媒体/.test(t)) return '媒体'
  if (/阅读|文章|写作|文档|内容/.test(t)) return '内容'
  if (/开发|工程|代码|dev/.test(t)) return '开发'
  return ''
}

export function deriveRoleLabel(name: string, specialty: string): string {
  return matchRoleFromText(name) || matchRoleFromText(specialty)
}

export function deriveShortName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length <= 7) return trimmed
  return `${trimmed.slice(0, 6)}…`
}

function readCliResult(rawJson: string): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  if (obj.ok === false) return null
  return obj.result && typeof obj.result === 'object' ? obj.result as Record<string, unknown> : obj
}

export function parseBotRosterJson(rawJson: string, scopedHost?: string): { bots: RawBotEntry[]; unreachableHosts: string[] } | null {
  const result = readCliResult(rawJson)
  if (!Array.isArray(result?.bots)) return null

  const entries: RawBotEntry[] = []
  for (const item of result.bots) {
    if (!item || typeof item !== 'object') continue
    const b = item as Record<string, unknown>
    // On --environment the server's own Bots have no routing metadata.
    // Never rebind a forwarded Bot or a synthetic name-only identity to it.
    if (scopedHost && (b.server != null || b.client != null || typeof b.id !== 'string' || !b.id.trim())) continue
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    if (!name) continue
    const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `name:${name}`
    const agent = typeof b.agent === 'string' && b.agent.trim() ? b.agent.trim() : 'unknown'
    const paused = Boolean(b.paused)
    const specialty = typeof b.specialty === 'string' ? b.specialty.trim() : ''
    const server = b.server && typeof b.server === 'object' ? (b.server as Record<string, unknown>) : null
    const remoteHost = server && typeof server.on === 'string' && server.on.trim() ? server.on.trim() : ''
    const remoteLabel = server && typeof server.name === 'string' && server.name.trim() ? server.name.trim() : remoteHost
    const host = scopedHost || remoteHost || 'local'
    const hostLabel = scopedHost || (remoteHost ? remoteLabel : '本机')
    const chatsObj = b.chats && typeof b.chats === 'object' ? (b.chats as Record<string, unknown>) : null
    const chatsCount = chatsObj && typeof chatsObj.count === 'number' && Number.isFinite(chatsObj.count) ? chatsObj.count : 1
    const hasHomeChat = chatsObj && typeof chatsObj.home === 'boolean' ? chatsObj.home : true

    entries.push({
      id,
      name,
      agent,
      paused,
      specialty,
      host,
      hostLabel,
      chatsCount,
      hasHomeChat
    })
  }
  if (!scopedHost && result.bots.length && !entries.length) return null
  return { bots: entries, unreachableHosts: parseUnreachableHosts(result.unreachable) }
}

export function parseBotListJson(rawJson: string): RawBotEntry[] {
  return parseBotRosterJson(rawJson)?.bots ?? []
}

function parseUnreachableHosts(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const names: string[] = []
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      names.push(item.trim())
    } else if (item && typeof item === 'object') {
      const host = item as Record<string, unknown>
      const name = [host.on, host.name, host.id].find((s): s is string => typeof s === 'string' && !!s.trim())
      if (name) names.push(name.trim())
    }
  }
  return Array.from(new Set(names.filter((name) => name !== 'local')))
}

export function parseUnreachableHostsJson(rawJson: string): string[] {
  return parseUnreachableHosts(readCliResult(rawJson)?.unreachable)
}

export function normalizeFolderWorkspaceSelector(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const id = raw.trim().replace(/^folder:/, '')
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || isGroupMemberProxySessionId(id)) return null
  return `folder:${id}`
}

type BotIdentity = { name: string; host: string; id?: string }

export function matchesBotWorktree(bot: BotIdentity, w: WorktreeRecord): boolean {
  if (w.sourceHost && w.sourceHost !== bot.host) return false
  if (!w.bot || w.bot !== bot.name) return false
  if (w.botId && w.botId !== bot.id) return false
  const envName = typeof w.environment?.name === 'string' ? w.environment.name.trim() : ''
  const envId = typeof w.environment?.id === 'string' ? w.environment.id.trim() : ''
  if (bot.host === 'local') {
    if (envName && envName !== 'local') return false
    if (envId && envId !== 'local') return false
    return !w.hostId || w.hostId === 'local'
  }
  if (envName === 'local' || envId === 'local') return false
  if (envName || envId) {
    if (envName !== bot.host && envId !== bot.host && `runtime:${envId}` !== bot.host) return false
    return !w.hostId || w.hostId === 'local' || w.hostId === bot.host ||
      (!!envId && (w.hostId === envId || w.hostId === `runtime:${envId}`))
  }
  return w.hostId === bot.host || (w.sourceHost === bot.host && (!w.hostId || w.hostId === 'local'))
}

export function findBotHomeFolderWorkspaceId(
  bot: BotIdentity,
  worktrees: readonly WorktreeRecord[]
): string | null {
  const homes = worktrees.filter((w) => w.botHome === true && !w.isArchived && matchesBotWorktree(bot, w))
  if (homes.length !== 1) return null
  const home = homes[0]
  if (home.workspaceKind && home.workspaceKind !== 'folder-workspace') return null
  if (home.addressUnavailable || home.address === null) return null
  if (!home.workspaceKind && !home.folderWorkspaceId &&
    !(typeof home.worktreeId === 'string' && home.worktreeId.startsWith('folder:'))) return null
  const selector = normalizeFolderWorkspaceSelector(home.folderWorkspaceId ?? home.worktreeId)
  if (!selector || (home.worktreeId && normalizeFolderWorkspaceSelector(home.worktreeId) !== selector)) return null
  if (home.address && home.address.worktree !== selector) return null
  if (home.address?.environment && home.address.environment !== (home.environment?.id || bot.host)) return null
  if (worktrees.some((w) => w !== home && normalizeFolderWorkspaceSelector(w.folderWorkspaceId ?? w.worktreeId) === selector)) {
    return null
  }
  // Bot and group snapshots use bare folder IDs. Only the Host API takes a selector.
  return selector.slice('folder:'.length)
}

export function parseBotListText(text: string): RawBotEntry[] {
  const entries: RawBotEntry[] = []
  const blocks = text.split(/\r?\n\r?\n+/).map((b) => b.trim()).filter(Boolean)

  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    const header = lines[0] ?? ''
    const headerMatch = header.match(/^"bot:([^"]+)"\s+\(([^)]+)\)(?:\s+id address:\s+bot:(\S+))?/)
    if (!headerMatch) continue

    const name = headerMatch[1].trim()
    const metaTokens = headerMatch[2].split(',').map((t) => t.trim().toLowerCase())
    const agent = metaTokens[0] || 'unknown'
    const paused = metaTokens.includes('paused')
    const id = headerMatch[3]?.trim() || `name:${name}`

    let host = 'local'
    let hostLabel = '本机'
    let specialty = ''
    let chatsCount = 1
    let hasHomeChat = true

    for (const line of lines.slice(1)) {
      const trimmed = line.trim()
      const onMatch = trimmed.match(/^On:\s+"([^"]+)"/)
      if (onMatch) {
        host = onMatch[1].trim()
        hostLabel = host
        continue
      }
      const forMatch = trimmed.match(/^For:\s+"(.*)"$/)
      if (forMatch) {
        specialty = forMatch[1].trim()
        continue
      }
      const chatsMatch = trimmed.match(/^Chats:\s+(\d+)/)
      if (chatsMatch) {
        chatsCount = Number.parseInt(chatsMatch[1], 10) || 1
        hasHomeChat = /Home/i.test(trimmed)
      }
    }

    entries.push({
      id,
      name,
      agent,
      paused,
      specialty,
      host,
      hostLabel,
      chatsCount,
      hasHomeChat
    })
  }
  return entries
}

export function parseBotRosterText(text: string) {
  const bots = parseBotListText(text)
  // Arbitrary CLI output (including an error on stdout) is not a confirmed empty list.
  if (!bots.length && !/^No bots(?: on this computer)?\.(?:\r?\n|$)/.test(text.trim())) return null
  const offline = text.matchAll(/^"([^"\r\n]+)": not reachable now, so its bots aren't listed\.\r?$/gm)
  return { bots, unreachableHosts: parseUnreachableHosts(Array.from(offline, (m) => m[1])) }
}

export function parseWorktreePageJson(rawJson: string, sourceHost?: string) {
  const result = readCliResult(rawJson)
  if (!Array.isArray(result?.worktrees)) return null
  const worktrees: WorktreeRecord[] = result.worktrees
    .filter((w) => w && typeof w === 'object')
    .map((w) => sourceHost ? { ...w, sourceHost } : w)
  const totalCount = typeof result.totalCount === 'number' && Number.isSafeInteger(result.totalCount) ? result.totalCount : 0
  return { worktrees, truncated: result.truncated === true, totalCount }
}

export function parseWorktreePsJson(rawJson: string, sourceHost?: string): WorktreeRecord[] {
  return parseWorktreePageJson(rawJson, sourceHost)?.worktrees ?? []
}

export function parseBotChatsJson(rawJson: string): BotChatItem[] {
  const result = readCliResult(rawJson)
  const chats = Array.isArray(result?.chats) ? result.chats : []

  const items: BotChatItem[] = []
  for (const raw of chats) {
    if (!raw || typeof raw !== 'object') continue
    const c = raw as Record<string, unknown>
    const id = typeof c.id === 'string' ? c.id.trim() : ''
    if (!id) continue
    const home = Boolean(c.home)
    const closed = Boolean(c.closed)
    const rawTitle = typeof c.title === 'string' && c.title.trim() ? c.title.trim() : ''
    const title = rawTitle || (home ? 'Home Chat' : `会话 ${id.slice(0, 8)}`)
    const lastActivityAt = typeof c.lastActivityAt === 'number' && Number.isFinite(c.lastActivityAt) ? c.lastActivityAt : null
    const lastAsked = typeof c.lastAsked === 'string' && c.lastAsked.trim() ? c.lastAsked.trim() : null
    const lastSaid = typeof c.lastSaid === 'string' && c.lastSaid.trim() ? c.lastSaid.trim() : null

    // Exclude internal group-member proxy sessions so single-bot chats never masquerade as group rooms.
    if (isBotGroupProxyChat({ id, lastAsked })) continue

    items.push({
      id,
      title,
      home,
      closed,
      lastActivityAt,
      lastAsked,
      lastSaid
    })
  }

  items.sort((a, b) => {
    if (a.home !== b.home) return a.home ? -1 : 1
    return (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)
  })

  return items
}

export function parseDbBotGroups(
  rows: readonly DbBotGroupRow[],
  sidebarRows: readonly DbBotGroupSidebarRow[] = []
): ParsedDbGroup[] {
  const sidebarByGroupId = new Map<string, { authorName: string | null; text: string | null; at: number | null }>()
  for (const sRow of sidebarRows) {
    if (!sRow || typeof sRow.group_id !== 'string' || typeof sRow.latest !== 'string') continue
    try {
      const parsed = JSON.parse(sRow.latest) as Record<string, unknown>
      if (!parsed || typeof parsed !== 'object') continue
      const authorName = typeof parsed.authorName === 'string' && parsed.authorName.trim() ? parsed.authorName.trim() : null
      const rawText = typeof parsed.text === 'string' ? parsed.text.replace(/\s+/g, ' ').trim() : ''
      const text = rawText ? rawText.slice(0, 120) : null
      const at = typeof parsed.at === 'number' && Number.isFinite(parsed.at) ? parsed.at : null
      sidebarByGroupId.set(sRow.group_id, { authorName, text, at })
    } catch {
      // Ignore malformed sidebar latest JSON.
    }
  }

  const groups: ParsedDbGroup[] = []
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || typeof row.record !== 'string') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(row.record)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object') continue
    const rec = parsed as Record<string, unknown>
    const rawId = (typeof rec.id === 'string' && rec.id.trim()) || row.id
    const name =
      (typeof rec.name === 'string' && rec.name.trim()) ||
      (typeof rec.title === 'string' && rec.title.trim()) ||
      rawId
    const icon = typeof rec.icon === 'string' && rec.icon.trim() ? rec.icon.trim() : '👥'
    const host = typeof rec.hostId === 'string' && rec.hostId.trim() ? rec.hostId.trim() : 'local'
    const folder = typeof rec.folder === 'string' && rec.folder.trim() ? rec.folder.trim() : null
    const folderWorkspaceId =
      typeof rec.folderWorkspaceId === 'string' && rec.folderWorkspaceId.trim() ? rec.folderWorkspaceId.trim() : null

    const memberKeys: string[] = []
    const memberSessions: BotGroupMemberSession[] = []
    const seenSessions = new Set<string>()
    const collect = (arr: unknown, defaultHost?: string): void => {
      if (!Array.isArray(arr)) return
      for (const item of arr) {
        if (typeof item === 'string' && item.trim()) {
          memberKeys.push(item.trim())
        } else if (item && typeof item === 'object') {
          const m = item as Record<string, unknown>
          const botId = typeof m.botId === 'string' && m.botId.trim() ? m.botId.trim() : ''
          const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : ''
          const sessionId = typeof m.sessionId === 'string' && m.sessionId.trim() ? m.sessionId.trim() : ''
          const mHost =
            (typeof m.hostId === 'string' && m.hostId.trim()) ||
            (typeof m.host === 'string' && m.host.trim()) ||
            defaultHost
          if (botId) memberKeys.push(botId)
          if (id) memberKeys.push(id)
          if (typeof m.name === 'string' && m.name.trim()) memberKeys.push(m.name.trim())
          if (typeof m.bot === 'string' && m.bot.trim()) memberKeys.push(m.bot.trim())
          const targetBotId = botId || id
          if (targetBotId && sessionId) {
            const dedupeKey = `${targetBotId}::${sessionId}`
            if (!seenSessions.has(dedupeKey)) {
              seenSessions.add(dedupeKey)
              const entry: BotGroupMemberSession = { botId: targetBotId, sessionId }
              if (mHost && mHost !== 'local') entry.host = mHost
              memberSessions.push(entry)
            }
          }
        }
      }
    }
    collect(rec.members, host)
    collect(rec.botIds, host)
    collect(rec.remoteMembers)

    const latest = sidebarByGroupId.get(rawId) ?? sidebarByGroupId.get(row.id)
    groups.push({
      id: `db:${rawId}`,
      rawId,
      name,
      icon,
      host,
      folder,
      folderWorkspaceId,
      memberKeys: Array.from(new Set(memberKeys)),
      memberSessions,
      latestPreview: latest?.text ?? null,
      latestAuthor: latest?.authorName ?? null,
      lastActivityAt: latest?.at ?? null
    })
  }
  return groups
}

export function normalizeCustomGroups(raw: unknown): CustomGroupConfig[] {
  if (!Array.isArray(raw)) return []
  const result: CustomGroupConfig[] = []
  const seenIds = new Set<string>()

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const g = item as Record<string, unknown>
    const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim() : ''
    const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim() : ''
    if (!id || !name || seenIds.has(id)) continue
    seenIds.add(id)
    const icon = sanitizeCustomGroupIconForStorage(g.icon)
    const botIds = Array.isArray(g.botIds)
      ? Array.from(new Set(g.botIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
      : []
    result.push({ id, name, icon, botIds })
  }
  return result
}

function mapAgentStateToBotStatus(state: string | null | undefined): BotStatus | null {
  if (typeof state !== 'string' || !state) return null
  const s = state.toLowerCase()
  if (s === 'blocked' || s === 'waiting' || s === 'permission') return 'waiting'
  if (s === 'working' || s === 'running') return 'working'
  return null
}

const STATUS_PRIORITY: Record<BotStatus, number> = {
  waiting: 3,
  working: 2,
  idle: 1,
  paused: 0
}

const LIVE_SIGNAL_STALE_MS = 10 * 60 * 1000

function cleanActivityTitle(raw: string | null | undefined, botName: string): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text || text === botName) return null
  return text.slice(0, 80)
}

export function deriveTaskSummary(params: {
  status: BotStatus
  hostUnreachable?: boolean
  activeTaskTitle?: string | null
  specialty?: string
}): string {
  if (params.hostUnreachable) return '节点暂时不可达'
  if (params.status === 'paused') return '已暂停运行'
  if (params.status === 'waiting') {
    return params.activeTaskTitle || '等待你的确认'
  }
  if (params.status === 'working') {
    return params.activeTaskTitle || '正在处理任务'
  }
  const spec = typeof params.specialty === 'string' ? params.specialty.trim() : ''
  return spec || '暂无进行中的任务'
}

function matchesHostDomain(botHost: string, w: WorktreeRecord): boolean {
  if (w.sourceHost && w.sourceHost !== botHost) return false
  const envName = typeof w.environment?.name === 'string' ? w.environment.name.trim() : ''
  const envId = typeof w.environment?.id === 'string' ? w.environment.id.trim() : ''
  if (botHost === 'local') {
    if (envName && envName !== 'local') return false
    if (envId && envId !== 'local') return false
    return !w.hostId || w.hostId === 'local'
  }
  if (envName === 'local' || envId === 'local') return false
  if (envName || envId) {
    if (envName !== botHost && envId !== botHost && `runtime:${envId}` !== botHost) return false
    return !w.hostId || w.hostId === 'local' || w.hostId === botHost ||
      (!!envId && (w.hostId === envId || w.hostId === `runtime:${envId}`))
  }
  return w.hostId === botHost || (w.sourceHost === botHost && (!w.hostId || w.hostId === 'local'))
}

function matchesProxySessionKey(paneKeyOrSession: string, proxySessionIds: ReadonlySet<string>): boolean {
  if (!paneKeyOrSession || proxySessionIds.size === 0) return false
  for (const sid of proxySessionIds) {
    if (
      paneKeyOrSession === sid ||
      paneKeyOrSession.startsWith(`structured-agent-session-${sid}`) ||
      paneKeyOrSession.includes(`-${sid}:`)
    ) {
      return true
    }
  }
  return false
}

export function inferBotStatus(
  bot: RawBotEntry,
  worktrees: readonly WorktreeRecord[],
  liveSignals: readonly LiveAgentSignal[],
  now = Date.now(),
  dbGroups: readonly ParsedDbGroup[] = []
): { status: BotStatus; unread: boolean; lastActivityAt: number | null; activeTaskTitle: string | null } {
  let unread = false
  let lastActivityAt: number | null = null
  let inferred: BotStatus = bot.paused ? 'paused' : 'idle'
  let bestTaskTitle: string | null = null
  let bestTaskPriority = -1
  let bestTaskAt = -1

  const considerTask = (st: BotStatus, rawTitle: string | null | undefined, at: number | null | undefined): void => {
    const title = cleanActivityTitle(rawTitle, bot.name)
    if (!title) return
    const priority = STATUS_PRIORITY[st]
    const ts = typeof at === 'number' && Number.isFinite(at) ? at : 0
    if (priority > bestTaskPriority || (priority === bestTaskPriority && ts >= bestTaskAt)) {
      bestTaskPriority = priority
      bestTaskAt = ts
      bestTaskTitle = title
    }
  }

  const botWorktrees = worktrees.filter((w) => matchesBotWorktree(bot, w))
  const botWorktreeSet = new Set(botWorktrees)
  const botWorktreeIds = new Set<string>()
  const ownedPaneKeys = new Set<string>()
  const proxySessionIds = new Set<string>()

  // 1. 收集该 Bot 在群聊中的 proxy/member session ID（用于命中跨工作区群聊代理会话及其派生子 Worker）
  for (const dg of dbGroups) {
    for (const ms of dg.memberSessions || []) {
      const msHost = ms.host || dg.host || 'local'
      if (msHost !== bot.host) continue
      if (ms.botId === bot.id && typeof ms.sessionId === 'string' && ms.sessionId.trim()) {
        proxySessionIds.add(ms.sessionId.trim().replace(/^chat:/, ''))
      }
    }
  }

  // 2. 收集该 Bot 自身工作区（botHome 及名下工作区）中的所有会话 paneKey
  const evaluateAgent = (ag: WorktreeAgentRecord, wt: WorktreeRecord): void => {
    if (!ag || typeof ag !== 'object') return
    if (typeof ag.updatedAt === 'number' && Number.isFinite(ag.updatedAt)) {
      if (lastActivityAt === null || ag.updatedAt > lastActivityAt) {
        lastActivityAt = ag.updatedAt
      }
    }
    if (bot.paused) return
    const st =
      mapAgentStateToBotStatus(ag.state) ??
      mapAgentStateToBotStatus(ag.mainAgent?.state) ??
      mapAgentStateToBotStatus(ag.activity?.status)
    if (st && STATUS_PRIORITY[st] > STATUS_PRIORITY[inferred]) {
      inferred = st
    }
    if (st === 'waiting' || st === 'working') {
      const candidateTitle = ag.activity?.title || ag.conversationName
      considerTask(st, candidateTitle, ag.updatedAt ?? wt.lastActivityAt)
    }
  }

  for (const wt of botWorktrees) {
    if (wt.worktreeId) botWorktreeIds.add(wt.worktreeId)
    if (wt.unread) unread = true
    if (typeof wt.lastActivityAt === 'number' && Number.isFinite(wt.lastActivityAt)) {
      if (lastActivityAt === null || wt.lastActivityAt > lastActivityAt) {
        lastActivityAt = wt.lastActivityAt
      }
    }
    if (Array.isArray(wt.agents)) {
      for (const ag of wt.agents) {
        if (!ag || typeof ag !== 'object') continue
        const pk = typeof ag.paneKey === 'string' ? ag.paneKey.trim() : ''
        if (pk) ownedPaneKeys.add(pk)
        evaluateAgent(ag, wt)
      }
    }
  }

  // 3. 建立同节点域全部 worktree agents 的父子 paneKey 索引，支持沿 parentPaneKey / activity.childOf 多级追溯（带防环）
  const domainEntries: Array<{ wt: WorktreeRecord; ag: WorktreeAgentRecord; paneKey: string; parents: string[] }> = []
  const parentRefsByPaneKey = new Map<string, string[]>()

  for (const wt of worktrees) {
    if (!matchesHostDomain(bot.host, wt) || !Array.isArray(wt.agents)) continue
    for (const ag of wt.agents) {
      if (!ag || typeof ag !== 'object') continue
      const pk = typeof ag.paneKey === 'string' ? ag.paneKey.trim() : ''
      const sid = typeof ag.sessionId === 'string' ? ag.sessionId.trim().replace(/^chat:/, '') : ''
      const p1 = typeof ag.parentPaneKey === 'string' ? ag.parentPaneKey.trim() : ''
      const p2 = typeof ag.activity?.childOf === 'string' ? ag.activity.childOf.trim() : ''
      const parents: string[] = []
      if (p1) parents.push(p1)
      if (p2 && p2 !== p1) parents.push(p2)

      // 若该 agent 本身就是该 Bot 的群聊 proxy/member session，直接归为种子 paneKey
      if ((pk && matchesProxySessionKey(pk, proxySessionIds)) || (sid && proxySessionIds.has(sid))) {
        if (pk) ownedPaneKeys.add(pk)
        if (!botWorktreeSet.has(wt)) {
          evaluateAgent(ag, wt)
        }
      }

      if (pk && parents.length > 0) {
        const existing = parentRefsByPaneKey.get(pk)
        if (existing) {
          for (const p of parents) {
            if (!existing.includes(p)) existing.push(p)
          }
        } else {
          parentRefsByPaneKey.set(pk, [...parents])
        }
      }

      if (!botWorktreeSet.has(wt) && parents.length > 0) {
        domainEntries.push({ wt, ag, paneKey: pk, parents })
      }
    }
  }

  const belongsToBotByLineage = (initialParents: readonly string[], selfPaneKey: string): boolean => {
    const queue: string[] = [...initialParents]
    const visited = new Set<string>()
    if (selfPaneKey) visited.add(selfPaneKey)

    while (queue.length > 0) {
      const current = queue.shift()!
      if (!current || visited.has(current)) continue
      visited.add(current)
      if (ownedPaneKeys.has(current) || matchesProxySessionKey(current, proxySessionIds)) {
        return true
      }
      const upstream = parentRefsByPaneKey.get(current)
      if (upstream) {
        for (const up of upstream) {
          if (!visited.has(up)) queue.push(up)
        }
      }
    }
    return false
  }

  for (const entry of domainEntries) {
    if (!belongsToBotByLineage(entry.parents, entry.paneKey)) continue
    if (entry.paneKey) ownedPaneKeys.add(entry.paneKey)
    if (typeof entry.wt.lastActivityAt === 'number' && Number.isFinite(entry.wt.lastActivityAt)) {
      if (lastActivityAt === null || entry.wt.lastActivityAt > lastActivityAt) {
        lastActivityAt = entry.wt.lastActivityAt
      }
    }
    evaluateAgent(entry.ag, entry.wt)
  }

  // 4. 聚合实时 agent.status.changed 信号（支持按子 Worker paneKey 直接命中）
  if (!bot.paused) {
    for (const sig of liveSignals) {
      if (
        typeof sig.receivedAt === 'number' &&
        Number.isFinite(sig.receivedAt) &&
        now > 0 &&
        now - sig.receivedAt > LIVE_SIGNAL_STALE_MS
      ) {
        continue
      }
      const sigPaneKey = typeof sig.paneKey === 'string' ? sig.paneKey.trim() : ''
      const matchedByPaneKey = Boolean(
        sigPaneKey && (ownedPaneKeys.has(sigPaneKey) || matchesProxySessionKey(sigPaneKey, proxySessionIds))
      )
      const matchedByWorkspace = Boolean(sig.workspaceId && botWorktreeIds.has(sig.workspaceId))
      const matchedByTitle = Boolean(
        sig.title && (sig.title === bot.name || sig.title.includes(bot.name))
      )
      if (!matchedByPaneKey && !matchedByWorkspace && !matchedByTitle) continue
      const st = mapAgentStateToBotStatus(sig.state)
      if (st && STATUS_PRIORITY[st] > STATUS_PRIORITY[inferred]) {
        inferred = st
      }
      if (st === 'waiting' || st === 'working') {
        considerTask(st, sig.title, sig.receivedAt)
      }
    }
  }

  // 仅当最终处于 waiting 或 working 状态时保留活跃任务标题，防止历史任务误展示
  const activeTaskTitle = inferred === 'waiting' || inferred === 'working' ? bestTaskTitle : null
  return { status: inferred, unread, lastActivityAt, activeTaskTitle }
}

export function countStatuses(bots: readonly BotItem[]): StatusCounts {
  const counts: StatusCounts = {
    all: bots.length,
    waiting: 0,
    working: 0,
    idle: 0,
    paused: 0
  }
  for (const bot of bots) {
    counts[bot.status] += 1
  }
  return counts
}

export function sortBots(bots: BotItem[]): BotItem[] {
  return bots.sort((a, b) => {
    const pDiff = STATUS_PRIORITY[b.status] - STATUS_PRIORITY[a.status]
    if (pDiff !== 0) return pDiff
    if (a.isRemote !== b.isRemote) return a.isRemote ? 1 : -1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
}

export function buildBotsSnapshot(params: {
  rawBots: readonly RawBotEntry[]
  localMetaById: ReadonlyMap<string, LocalBotMeta>
  localMetaByName: ReadonlyMap<string, LocalBotMeta>
  avatarAssets?: ReadonlyMap<string, string> | Record<string, string>
  worktrees: readonly WorktreeRecord[]
  liveSignals: readonly LiveAgentSignal[]
  dbGroups: readonly ParsedDbGroup[]
  customGroups: readonly CustomGroupConfig[]
  unreachableHosts?: readonly string[]
  warnings?: readonly string[]
  now?: number
}): BotsSnapshot {
  const { rawBots, localMetaById, localMetaByName, worktrees, liveSignals, dbGroups, customGroups } = params
  const unreachableSet = new Set(
    (params.unreachableHosts ?? []).map((h) => h.trim()).filter((h) => h.length > 0 && h !== 'local')
  )
  const usedAvatarAssets: Record<string, string> = {}
  const lookupAsset = (key: string): string | undefined => {
    if (!params.avatarAssets) return undefined
    if (params.avatarAssets instanceof Map) return params.avatarAssets.get(key)
    return (params.avatarAssets as Record<string, string>)[key]
  }

  // 预统计每个 Bot 关联的内部群聊代理会话数，扣除后使单 Bot 会话数与浮层可点开的单聊数一致
  const proxySessionsByBot = new Map<string, Set<string>>()
  for (const dg of dbGroups) {
    for (const ms of dg.memberSessions) {
      if (!ms.botId || !ms.sessionId || !isGroupMemberProxySessionId(ms.sessionId)) continue
      const msHost = ms.host || dg.host || 'local'
      const key = buildMemberKey(msHost, ms.botId)
      let set = proxySessionsByBot.get(key)
      if (!set) {
        set = new Set<string>()
        proxySessionsByBot.set(key, set)
      }
      set.add(ms.sessionId)
    }
  }

  const items: BotItem[] = rawBots.map((raw) => {
    const meta = localMetaById.get(raw.id) ?? (raw.host === 'local' ? localMetaByName.get(raw.name) : undefined)
    const rawAvatar = meta?.avatar ?? null
    const agent = raw.agent !== 'unknown' ? raw.agent : meta?.agent ?? 'unknown'
    const { emoji, accentColor } = deriveBotVisual(raw.name, rawAvatar, raw.specialty)
    const { status, unread, lastActivityAt, activeTaskTitle } = inferBotStatus(
      raw,
      worktrees,
      liveSignals,
      params.now ?? Date.now(),
      dbGroups
    )
    const isRemote = raw.host !== 'local'
    const hostUnreachable = isRemote && unreachableSet.has(raw.host)
    // Current CLI worktree summaries identify bots by name, not by bot UUID.
    // A name must be unique on the requested host before it can identify a Home.
    const ambiguous = isRemote && rawBots.some((b) => b !== raw && b.host === raw.host && b.name === raw.name)
    const folderWorkspaceId = hostUnreachable || ambiguous ? null : findBotHomeFolderWorkspaceId(raw, worktrees)

    let avatarKey: string | null = null
    let avatarVersion: string | null = meta?.avatarVersion ?? null
    // 防止 BotItem.avatar 直接携带超长 data:image/ 内联内容导致广播超限
    let avatar: string | null = rawAvatar && rawAvatar.startsWith('data:image/') ? 'inline-custom' : rawAvatar

    if (meta?.avatarDataUrl) {
      avatarKey = meta.avatarKey || `custom:${raw.id}`
      usedAvatarAssets[avatarKey] = meta.avatarDataUrl
    } else if (meta?.avatarKey) {
      // 允许独立传递 avatarKey（按需分块加载模式，快照不内联原图 Base64）
      avatarKey = meta.avatarKey
      const assetUrl = lookupAsset(avatarKey)
      if (assetUrl) {
        usedAvatarAssets[avatarKey] = assetUrl
      }
    } else if (rawAvatar) {
      const mascotId = parseMascotId(rawAvatar)
      if (mascotId) {
        const key = `mascot:${mascotId}`
        avatarKey = key
        const assetUrl = lookupAsset(key)
        if (assetUrl) {
          usedAvatarAssets[key] = assetUrl
        }
      } else if (rawAvatar.startsWith('data:image/')) {
        avatarKey = `custom:${raw.id}`
        if (!avatarVersion) avatarVersion = `inline-${rawAvatar.length}`
        const assetUrl = lookupAsset(avatarKey)
        if (assetUrl) {
          usedAvatarAssets[avatarKey] = assetUrl
        } else {
          usedAvatarAssets[avatarKey] = rawAvatar
        }
      }
    }

    const avatarColor = isHexColor(meta?.avatarColor)
      ? meta.avatarColor.trim()
      : parseMascotId(rawAvatar)
        ? DEFAULT_MASCOT_BG_COLOR
        : null

    const memberKey = buildMemberKey(raw.host, raw.id)
    const proxyCount = proxySessionsByBot.get(memberKey)?.size ?? 0
    const directChatsCount = Math.max(raw.hasHomeChat ? 1 : 0, raw.chatsCount - proxyCount)
    const roleLabel = deriveRoleLabel(raw.name, raw.specialty)
    const taskSummary = deriveTaskSummary({
      status,
      hostUnreachable,
      activeTaskTitle,
      specialty: raw.specialty
    })

    return {
      id: raw.id,
      memberKey,
      name: raw.name,
      shortName: deriveShortName(raw.name),
      agent,
      avatar,
      avatarKey,
      avatarVersion,
      avatarColor,
      emoji,
      accentColor,
      roleLabel,
      specialty: raw.specialty,
      taskSummary,
      paused: raw.paused,
      host: raw.host,
      hostLabel: isRemote ? raw.hostLabel : '本机',
      isRemote,
      chatsCount: directChatsCount,
      hasHomeChat: raw.hasHomeChat,
      status,
      unread,
      lastActivityAt,
      groupId: null,
      nativeGroupIds: [],
      customGroupId: null,
      folderWorkspaceId,
      hostUnreachable
    }
  })

  // 1. 构建完整的 Orca 原生群聊关系（只读、多对多，绝不因自定义分组而丢失或隐藏）
  const nativeGroups: BotGroup[] = []
  for (const dg of dbGroups) {
    const members: BotItem[] = []
    for (const bot of items) {
      const matched =
        dg.memberKeys.includes(bot.memberKey) ||
        dg.memberKeys.includes(bot.id) ||
        dg.memberKeys.includes(bot.name) ||
        dg.memberKeys.includes(`bot:${bot.name}`)
      if (matched) {
        if (!bot.nativeGroupIds.includes(dg.id)) {
          bot.nativeGroupIds.push(dg.id)
        }
        members.push(bot)
      }
    }
    if (members.length === 0) continue
    sortBots(members)
    nativeGroups.push({
      id: dg.id,
      name: dg.name,
      icon: dg.icon || '👥',
      source: 'db',
      botIds: members.map((m) => m.id),
      bots: members,
      counts: countStatuses(members),
      groupId: dg.rawId,
      host: dg.host,
      folder: dg.folder,
      folderWorkspaceId: dg.folderWorkspaceId,
      memberSessions: dg.memberSessions,
      canOpenGroupChat: Boolean(dg.folderWorkspaceId),
      latestPreview: dg.latestPreview,
      latestAuthor: dg.latestAuthor,
      lastActivityAt: dg.lastActivityAt
    })
  }

  // 2. 构建自定义分组（仅在自定义分组内部互斥，不影响原生群聊关系）
  const assignedCustomKeys = new Set<string>()
  const customGroupList: BotGroup[] = []
  for (const cg of customGroups) {
    const members: BotItem[] = []
    for (const bot of items) {
      if (assignedCustomKeys.has(bot.memberKey)) continue
      const matched =
        cg.botIds.includes(bot.memberKey) ||
        cg.botIds.includes(bot.id) ||
        cg.botIds.includes(bot.name)
      if (matched) {
        bot.customGroupId = cg.id
        assignedCustomKeys.add(bot.memberKey)
        members.push(bot)
      }
    }
    sortBots(members)
    customGroupList.push({
      id: cg.id,
      name: cg.name,
      icon: cg.icon || '👥',
      source: 'custom',
      botIds: members.map((m) => m.id),
      bots: members,
      counts: countStatuses(members),
      canOpenGroupChat: false
    })
  }

  // 向后兼容 groupId 字段：优先自定义分组，其次首个原生群聊
  for (const bot of items) {
    bot.groupId = bot.customGroupId ?? bot.nativeGroupIds[0] ?? null
  }

  const groups: BotGroup[] = [...customGroupList, ...nativeGroups]

  // 3. 独立 Bot：既不在任何自定义分组、也不在任何原生群聊中
  const soloBots = sortBots(items.filter((b) => !b.customGroupId && b.nativeGroupIds.length === 0))

  // 去重后的唯一 Bot 成员库
  const uniqueBots = sortBots([...items])

  // Host summary list
  const hostMap = new Map<string, HostNodeInfo>()
  for (const bot of items) {
    const existing = hostMap.get(bot.host)
    if (existing) {
      existing.count += 1
    } else {
      hostMap.set(bot.host, {
        id: bot.host,
        label: bot.hostLabel,
        count: 1,
        isRemote: bot.isRemote,
        ...(bot.hostUnreachable ? { unreachable: true } : {})
      })
    }
  }
  for (const hostName of unreachableSet) {
    const existing = hostMap.get(hostName)
    if (existing) {
      existing.unreachable = true
    } else {
      hostMap.set(hostName, {
        id: hostName,
        label: hostName,
        count: 0,
        isRemote: true,
        unreachable: true
      })
    }
  }
  const hosts = Array.from(hostMap.values()).sort((a, b) => {
    if (a.isRemote !== b.isRemote) return a.isRemote ? 1 : -1
    return a.label.localeCompare(b.label, 'zh-CN')
  })

  return {
    bots: uniqueBots,
    groups,
    nativeGroups,
    soloBots,
    customGroups: customGroups.map((g) => ({ ...g, botIds: [...g.botIds] })),
    avatarAssets: usedAvatarAssets,
    hosts,
    unreachableHosts: Array.from(unreachableSet),
    counts: countStatuses(items),
    updatedAt: params.now ?? Date.now(),
    warnings: [...(params.warnings ?? [])]
  }
}

export function formatStatusBarSummary(counts: StatusCounts): {
  text: string
  tone: 'neutral' | 'success' | 'warning'
  tooltip: string
} {
  const tooltip = `Bot 指挥台：共 ${counts.all} 个 Bot（${counts.waiting} 等你处理，${counts.working} 工作中，${counts.idle} 空闲，${counts.paused} 已暂停）`
  if (counts.waiting > 0 && counts.working > 0) {
    return {
      text: `${counts.waiting} 等你 · ${counts.working} 运行`,
      tone: 'warning',
      tooltip
    }
  }
  if (counts.waiting > 0) {
    return {
      text: `${counts.waiting} 个 Bot 等你`,
      tone: 'warning',
      tooltip
    }
  }
  if (counts.working > 0) {
    return {
      text: `${counts.working} 个 Bot 工作中`,
      tone: 'success',
      tooltip
    }
  }
  return {
    text: `${counts.all} 个 Bot`,
    tone: 'neutral',
    tooltip
  }
}
