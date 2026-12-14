// src/panel-core.js 类型声明，供 TypeScript 检查与单元测试使用。
export const STATUS_LABELS: Record<string, string>
export const GROUP_MEMBER_PROXY_SESSION_PREFIX: string
export function isGroupMemberProxySessionId(sessionId: unknown): boolean
export function escapeHtml(value: unknown): string
export function createInitialPanelState(defaultView?: string): any
export function botOpenError(bot: any, chatId?: string): string
export function buildOpenChatPayload(bot: any, chatId?: string): any
export function buildListChatsPayload(bot: any, includeAll?: boolean): any
export function buildOpenGroupChatPayload(group: any): any
export function resolveBotAvatarUrl(bot: any, snapshot: any, avatarCache: any): string | null
export function renderAvatarInnerHtml(bot: any, snapshot: any, avatarCache: any, mini?: boolean): string
export function getVisibleSections(snapshot: any, state: any): any[]
export function reorderGroupIds(existingOrder: string[], visibleIds: string[], sourceId: string, targetId: string, position?: 'before' | 'after'): string[]
export function getAllBotsFromSnapshot(snapshot: any): any[]
export function getFilteredUniqueBots(snapshot: any, state: any): any[]
export function paginateList(items: any[], page: number, pageSize: number): any
export function findPanelBot(snapshot: any, id: any, host: any): any
export function shortHostBadge(hostLabel: any): string
export function getBotMemberKey(bot: any): string
export function renderSectionsHtml(sections: any[], state: any): string
export function renderTableViewHtml(bots: any[], state: any): string
export function renderStatusPillsHtml(counts: any, activeStatus: string): string
export function renderHostOptionsHtml(hosts: any[], activeHost: string): string
export function renderGroupFilterOptionsHtml(snapshot: any, activeGroupFilter: string): string
export function renderChatsDrawerHtml(state: any): string
export function renderManagerHtml(draftGroups: any[], allBots: any[], snapshot: any, avatarCache: any, activeDraftGroupId?: string | null, confirmDeleteId?: string | null, memberFilter?: string): string
