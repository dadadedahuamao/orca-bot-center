// Shared panel <-> worker RPC protocol and domain types.

export type BotStatus = 'working' | 'waiting' | 'idle' | 'paused'

export type ViewMode = 'grid' | 'list'

export type OpenTargetType = 'group' | 'bot' | 'chat'

export interface StatusCounts {
  all: number
  waiting: number
  working: number
  idle: number
  paused: number
}

export interface BotItem {
  id: string
  /** 唯一成员身份键：`${host}::${id}`，避免跨节点同 ID 冲突。 */
  memberKey: string
  name: string
  shortName: string
  agent: string
  avatar: string | null
  avatarKey: string | null
  /** 头像版本标识（基于 mtimeMs 与 size 或内容哈希），用于前端缓存失效。 */
  avatarVersion?: string | null
  avatarColor: string | null
  avatarUrl?: string | null
  emoji: string
  accentColor: string
  /** 简短角色标签（如前端/后端/测试/设计等）。 */
  roleLabel?: string
  specialty: string
  /** 当前实时任务动态摘要（按状态优先级与时效生成）。 */
  taskSummary: string
  paused: boolean
  host: string
  hostLabel: string
  isRemote: boolean
  chatsCount: number
  hasHomeChat: boolean
  status: BotStatus
  unread: boolean
  lastActivityAt: number | null
  /** 向后兼容的主展示分组 ID。 */
  groupId: string | null
  /** 所属全部 Orca 原生群聊 ID（只读、支持多对多）。 */
  nativeGroupIds: string[]
  /** 所属自定义分组 ID（最多一个）。 */
  customGroupId: string | null
  /** Bare ID of the unique botHome folder, never an arbitrary child workspace. */
  folderWorkspaceId?: string | null
  hostUnreachable?: boolean
}

export interface BotGroupMemberSession {
  botId: string
  sessionId: string
  host?: string
}

export interface BotGroup {
  id: string
  name: string
  icon: string
  source: 'db' | 'custom'
  botIds: string[]
  bots: BotItem[]
  counts: StatusCounts
  groupId?: string | null
  host?: string
  folder?: string | null
  folderWorkspaceId?: string | null
  memberSessions?: BotGroupMemberSession[]
  canOpenGroupChat?: boolean
  latestPreview?: string | null
  latestAuthor?: string | null
  lastActivityAt?: number | null
}

export interface CustomGroupConfig {
  id: string
  name: string
  icon: string
  botIds: string[]
}

export interface HostNodeInfo {
  id: string
  label: string
  count: number
  isRemote: boolean
  unreachable?: boolean
}

export interface BotChatItem {
  id: string
  title: string
  home: boolean
  closed: boolean
  lastActivityAt: number | null
  lastAsked: string | null
  lastSaid: string | null
}

export interface BotsSnapshot {
  /** 去重后的唯一 Bot 成员库。 */
  bots: BotItem[]
  /** 展示分组列表（自定义分组 + Orca 原生群聊，互不吞噬）。 */
  groups: BotGroup[]
  /** 完整 Orca 原生群聊关系（只读，不因自定义分组而丢失）。 */
  nativeGroups: BotGroup[]
  /** 既未归属自定义分组也不在任何原生群聊中的独立 Bot。 */
  soloBots: BotItem[]
  customGroups: CustomGroupConfig[]
  avatarAssets: Record<string, string>
  hosts: HostNodeInfo[]
  unreachableHosts?: string[]
  /** 基于唯一 Bot 成员库统计的状态数，绝不重复计数。 */
  counts: StatusCounts
  updatedAt: number
  /** Only a failed roster read. An empty list and an offline peer are valid results. */
  rosterError?: { code: 'cli_unavailable' | 'read_failed'; message: string }
  warnings: string[]
}

export interface GetAvatarChunkInput {
  avatarKey: string
  offset?: number
  length?: number
}

export interface GetAvatarChunkOutput {
  ok: boolean
  avatarKey: string
  mime?: string
  chunkBase64?: string
  offset?: number
  nextOffset?: number
  totalBytes?: number
  done?: boolean
  version?: string | null
  code?: 'invalid_key' | 'not_found' | 'too_large' | 'read_failed'
  message?: string
}

export interface OpenChatInput {
  targetType?: 'bot' | 'chat'
  botName: string
  botId?: string
  host?: string
  chatId?: string
  /** Optional panel hint. The worker verifies it against live CLI data. */
  folderWorkspaceId?: string
}

export interface OpenChatOutput {
  ok: boolean
  targetType?: 'bot' | 'chat'
  chatId?: string
  workspaceId?: string
  code?:
    | 'invalid_target_type'
    | 'group_proxy_session_blocked'
    | 'missing_bot'
    | 'no_active_chat'
    | 'remote_host_unreachable'
    | 'missing_workspace_id'
    | 'workspace_mismatch'
    | 'workspace_open_failed'
    | 'focus_failed'
    | 'open_failed'
  message?: string
}

export interface OpenGroupChatInput {
  targetType?: 'group'
  groupId: string
  groupName?: string
  host?: string
  folderWorkspaceId?: string
}

export interface OpenGroupChatOutput {
  ok: boolean
  targetType: 'group'
  groupId?: string
  workspaceId?: string
  code?:
    | 'invalid_target_type'
    | 'missing_group_id'
    | 'group_proxy_session_blocked'
    | 'custom_group_not_chat'
    | 'missing_workspace_id'
    | 'workspace_open_failed'
    | 'group_open_unsupported'
  message?: string
}

export interface ListChatsInput {
  botName: string
  host?: string
  includeAll?: boolean
}

export interface ListChatsOutput {
  ok: boolean
  chats: BotChatItem[]
  message?: string
}

export interface SaveCustomGroupsInput {
  groups: CustomGroupConfig[]
}

export interface SaveCustomGroupsOutput {
  ok: boolean
  snapshot: BotsSnapshot
}

export type GroupIconStyle = 'vector' | 'cartoon' | '3d' | 'pixel'

export interface IconApiConfigSummary {
  mode: 'api' | 'vector'
  baseUrl: string
  model: string
  hasApiKey: boolean
  maskedApiKey: string
}

export interface GetIconApiConfigOutput {
  ok: boolean
  config: IconApiConfigSummary
}

export interface SaveIconApiConfigInput {
  mode?: 'api' | 'vector'
  baseUrl?: string
  apiKey?: string
  model?: string
  clearApiKey?: boolean
}

export interface SaveIconApiConfigOutput {
  ok: boolean
  config: IconApiConfigSummary
  message?: string
}

export interface GenerateGroupIconInput {
  prompt: string
  groupName?: string
  style?: GroupIconStyle
  seed?: number
}

export interface GenerateGroupIconOutput {
  ok: boolean
  mode: 'api' | 'vector'
  engineSource?: 'api' | 'cli'
  engineProvider?: string
  engineLabel?: string
  dataUrl?: string
  message?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Fetch grouped bots, solo bots, host list, and realtime status counts. */
    'bots.snapshot': { input: { force?: boolean } | undefined; output: BotsSnapshot }
    /** Fetch a single 512 KiB chunk of a bot avatar on demand. */
    'bots.getAvatarChunk': { input: GetAvatarChunkInput; output: GetAvatarChunkOutput }
    /** Open a local Home Chat, a paired Bot workspace, or an exact chatId. */
    'bots.openChat': { input: OpenChatInput; output: OpenChatOutput }
    /** Open an Orca Bot Group chat directly from a group header. */
    'bots.openGroupChat': { input: OpenGroupChatInput; output: OpenGroupChatOutput }
    /** List chats for a bot so the panel can jump to any session. */
    'bots.listChats': { input: ListChatsInput; output: ListChatsOutput }
    /** Save user-defined groups to plugin storage and return updated snapshot. */
    'bots.saveCustomGroups': { input: SaveCustomGroupsInput; output: SaveCustomGroupsOutput }
    /** Read sanitized icon AI API configuration summary (never exposes raw API key). */
    'bots.getIconApiConfig': { input: undefined; output: GetIconApiConfigOutput }
    /** Save icon AI API configuration to plugin storage or switch back to local vector mode. */
    'bots.saveIconApiConfig': { input: SaveIconApiConfigInput; output: SaveIconApiConfigOutput }
    /** Generate a custom group icon via configured image API or local AI / semantic vector engine. */
    'bots.generateGroupIcon': { input: GenerateGroupIconInput; output: GenerateGroupIconOutput }
    /** Report panel visibility changes so the status bar click can toggle show/hide accurately. */
    'bots.panelVisibility': { input: { visible: boolean }; output: { ok: true } }
  }

  interface PluginPanelEvents {
    /** Broadcast to open panels whenever bot status or grouping changes. */
    'bots.updated': BotsSnapshot
  }
}
