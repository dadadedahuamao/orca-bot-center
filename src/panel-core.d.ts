// src/panel-core.js 类型声明，供 TypeScript 检查与单元测试使用。
export const STATUS_LABELS: Record<string, string>
export const GROUP_MEMBER_PROXY_SESSION_PREFIX: string
export const CHATS_PARENT_COLLAPSE_KEY: string
export const PAGE_SIZE_OPTIONS: number[]
export const GROUP_ICONS: Array<{ id: string; label: string; svg: string }>
export const AI_ICON_STYLES: Array<{ id: string; label: string }>
export const S1_ICONS: Record<string, string>
export function isCustomImageIcon(icon: unknown): boolean
export function sanitizeUploadedSvgText(rawSvg: string): string | null
export function buildGroupInspirationPrompt(groupName?: string): string
export function resolveGroupIconId(group: any): string
export function resolveGroupIconValue(group: any): string
export function renderGroupGlyphInnerHtml(group: any): string
export function renderIconPopoverHtml(activeIconId: string): string
export function renderIconPickerPopoverHtml(pickerState?: any): string
export function isGroupMemberProxySessionId(sessionId: unknown): boolean
export function isChatParentOpen(collapsed: Record<string, boolean> | null | undefined): boolean
export function isChatChildOpen(collapsed: Record<string, boolean> | null | undefined, groupId: string): boolean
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
export function renderManagerHtml(
  draftGroups: any[],
  allBots: any[],
  snapshot: any,
  avatarCache: any,
  activeDraftGroupId?: string | null,
  confirmDeleteId?: string | null,
  memberFilter?: string,
  options?: {
    createError?: string
    createInputValue?: string
    readonlyExpanded?: boolean
    iconPopoverGroupId?: string | null
  }
): string
