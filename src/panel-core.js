// Pure panel state, filtering, pagination, and HTML rendering helpers.
// Shared by src/panel.js (browser frame) and src/panel.test.ts (Node unit tests).

export const STATUS_LABELS = {
  working: '工作中',
  waiting: '等你处理',
  idle: '空闲',
  paused: '已暂停'
}

export const GROUP_MEMBER_PROXY_SESSION_PREFIX = 'bot-group-member-'

export const PAGE_SIZE_OPTIONS = [10, 20, 50]

export function isGroupMemberProxySessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.trim().replace(/^chat:/, '').startsWith(GROUP_MEMBER_PROXY_SESSION_PREFIX)
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function getBotMemberKey(bot) {
  if (!bot) return ''
  if (typeof bot.memberKey === 'string' && bot.memberKey.trim()) return bot.memberKey.trim()
  const host = typeof bot.host === 'string' && bot.host.trim() ? bot.host.trim() : 'local'
  return `${host}::${bot.id || ''}`
}

export function createInitialPanelState(defaultView = 'grid') {
  return {
    view: defaultView === 'list' ? 'list' : 'grid',
    statusFilter: 'all',
    hostFilter: 'all',
    groupFilter: 'all',
    search: '',
    page: 1,
    pageSize: 10,
    selectedBotId: null,
    selectedBotHost: null,
    selectedGroupId: null,
    collapsed: {},
    groupOrder: [],
    managerOpen: false,
    managerDirty: false,
    managerConfirmClose: false,
    managerConfirmDeleteId: null,
    managerMemberFilter: 'all',
    activeDraftGroupId: null,
    draftGroups: [],
    avatarCache: {},
    expandedChatsBot: null,
    expandedChats: [],
    expandedChatsLoading: false,
    expandedChatsError: '',
    loading: true,
    snapshot: null
  }
}

export function botOpenError(bot, chatId) {
  if (!bot) return '未找到对应的 Bot，请刷新列表后重试。'
  if (isGroupMemberProxySessionId(chatId)) {
    return '已拦截打开成员 Bot 的内部群组代理会话，请直接点击群组「进群聊」进入。'
  }
  if (!bot.isRemote && (!bot.host || bot.host === 'local')) return ''
  if (!bot.host || bot.host === 'local') return '缺少远端节点信息，请刷新 Bot 列表后重试。'
  const node = bot.hostLabel || bot.host
  if (bot.hostUnreachable) return `远端节点 ${node} 离线或不可达，请检查连接后刷新。`
  if (!chatId && (typeof bot.folderWorkspaceId !== 'string' || !bot.folderWorkspaceId.trim())) {
    return `节点 ${node} 上的「${bot.name}」缺少主工作区 ID，请确认已同步后刷新。`
  }
  return ''
}

export function buildOpenChatPayload(bot, chatId) {
  const trimmedChatId = typeof chatId === 'string' && chatId.trim() ? chatId.trim() : ''
  const payload = {
    targetType: trimmedChatId ? 'chat' : 'bot',
    botName: typeof bot?.name === 'string' ? bot.name : ''
  }
  if (typeof bot?.id === 'string' && bot.id.trim()) {
    payload.botId = bot.id.trim()
  }
  if (typeof bot?.host === 'string' && bot.host.trim()) {
    payload.host = bot.host.trim()
  }
  if (trimmedChatId) {
    payload.chatId = trimmedChatId
  } else if (payload.host && payload.host !== 'local' && typeof bot.folderWorkspaceId === 'string' && bot.folderWorkspaceId.trim()) {
    payload.folderWorkspaceId = bot.folderWorkspaceId.trim()
  }
  return payload
}

export function buildListChatsPayload(bot, includeAll = false) {
  const payload = {
    botName: typeof bot?.name === 'string' ? bot.name : ''
  }
  if (typeof bot?.host === 'string' && bot.host.trim()) {
    payload.host = bot.host.trim()
  }
  if (includeAll) {
    payload.includeAll = true
  }
  return payload
}

export function buildOpenGroupChatPayload(group) {
  const payload = {
    targetType: 'group',
    groupId: typeof group?.id === 'string' ? group.id : ''
  }
  if (typeof group?.name === 'string' && group.name.trim()) {
    payload.groupName = group.name.trim()
  }
  if (typeof group?.host === 'string' && group.host.trim()) {
    payload.host = group.host.trim()
  }
  if (typeof group?.folderWorkspaceId === 'string' && group.folderWorkspaceId.trim()) {
    payload.folderWorkspaceId = group.folderWorkspaceId.trim()
  }
  return payload
}

export function resolveBotAvatarUrl(bot, snapshot, avatarCache) {
  if (!bot) return null
  if (typeof bot.avatarUrl === 'string' && bot.avatarUrl.startsWith('data:image/')) {
    return bot.avatarUrl
  }
  const key = bot.avatarKey
  if (!key) return null
  const fromSnap = snapshot?.avatarAssets?.[key]
  if (typeof fromSnap === 'string' && (fromSnap.startsWith('data:image/') || fromSnap.startsWith('blob:'))) {
    return fromSnap
  }
  const cached = avatarCache?.[key]
  if (typeof cached === 'string' && (cached.startsWith('data:image/') || cached.startsWith('blob:'))) {
    return cached
  }
  if (cached && typeof cached === 'object' && typeof cached.url === 'string') {
    const versionMatches = !bot.avatarVersion || !cached.version || cached.version === bot.avatarVersion
    if (versionMatches && (cached.url.startsWith('data:image/') || cached.url.startsWith('blob:'))) {
      return cached.url
    }
  }
  return null
}

export function renderAvatarInnerHtml(bot, snapshot, avatarCache, mini = false) {
  const url = resolveBotAvatarUrl(bot, snapshot, avatarCache)
  const cls = mini ? 'mini-avatar-img' : 'avatar-img'
  const keyAttr = bot?.avatarKey ? ` data-avatar-key="${escapeHtml(bot.avatarKey)}"` : ''
  const verAttr = bot?.avatarVersion ? ` data-avatar-version="${escapeHtml(bot.avatarVersion)}"` : ''
  if (url) {
    return `<img class="${cls}"${keyAttr}${verAttr} src="${escapeHtml(url)}" alt="${escapeHtml(bot?.name || '')}" />`
  }
  if (bot?.avatarKey) {
    return `<span class="avatar-placeholder${mini ? ' mini' : ''}"${keyAttr}${verAttr} data-avatar-mini="${mini ? '1' : '0'}" data-avatar-alt="${escapeHtml(bot?.name || '')}">${escapeHtml(bot?.emoji || '🤖')}</span>`
  }
  return escapeHtml(bot?.emoji || '🤖')
}

export function getAllBotsFromSnapshot(snapshot) {
  if (!snapshot) return []
  if (Array.isArray(snapshot.bots) && snapshot.bots.length > 0) {
    return snapshot.bots
  }
  const seen = new Map()
  for (const group of snapshot.groups || snapshot.teams || []) {
    for (const bot of group.bots || []) {
      const key = getBotMemberKey(bot)
      if (!seen.has(key)) seen.set(key, bot)
    }
  }
  for (const bot of snapshot.soloBots || []) {
    const key = getBotMemberKey(bot)
    if (!seen.has(key)) seen.set(key, bot)
  }
  return Array.from(seen.values())
}

export function findPanelBot(snapshot, id, host) {
  if (!snapshot || !id) return null
  const normalizedHost = host || 'local'
  if (Array.isArray(snapshot.bots) && snapshot.bots.length > 0) {
    const matches = snapshot.bots.filter((bot) => bot.id === id && (bot.host || 'local') === normalizedHost)
    return matches.length === 1 ? matches[0] : null
  }
  const seenInGroups = new Map()
  for (const group of snapshot.groups || snapshot.teams || []) {
    for (const bot of group.bots || []) {
      const k = getBotMemberKey(bot)
      if (!seenInGroups.has(k)) seenInGroups.set(k, bot)
    }
  }
  const rawList = [...seenInGroups.values(), ...(snapshot.soloBots || [])]
  const matches = rawList.filter((bot) => bot.id === id && (bot.host || 'local') === normalizedHost)
  return matches.length === 1 ? matches[0] : null
}

function botMatchesFilter(bot, state, groupNamesText = '') {
  if (state.statusFilter && state.statusFilter !== 'all' && bot.status !== state.statusFilter) return false
  if (state.hostFilter && state.hostFilter !== 'all' && bot.host !== state.hostFilter) return false
  const q = (state.search || '').trim().toLowerCase()
  if (q) {
    const haystack = [
      bot.name,
      bot.roleLabel || '',
      bot.specialty || '',
      bot.taskSummary || '',
      groupNamesText,
      bot.hostLabel || ''
    ].join(' ').toLowerCase()
    if (!haystack.includes(q)) return false
  }
  return true
}

export function reorderGroupIds(existingOrder, visibleIds, sourceId, targetId, position = 'before') {
  if (!sourceId || !targetId || sourceId === targetId) {
    return Array.isArray(existingOrder) ? [...existingOrder] : [...(visibleIds || [])]
  }
  const merged = []
  const seen = new Set()
  for (const id of existingOrder || []) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id)
      merged.push(id)
    }
  }
  for (const id of visibleIds || []) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id)
      merged.push(id)
    }
  }
  const fromIdx = merged.indexOf(sourceId)
  if (fromIdx === -1) return merged
  merged.splice(fromIdx, 1)
  const targetIdx = merged.indexOf(targetId)
  if (targetIdx === -1) {
    merged.push(sourceId)
    return merged
  }
  const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx
  merged.splice(insertIdx, 0, sourceId)
  return merged
}

export function getVisibleSections(snapshot, state) {
  if (!snapshot) return []
  const groupFilter = state.groupFilter || 'all'
  const sections = []

  const rawGroups = snapshot.groups || snapshot.teams || []
  for (const group of rawGroups) {
    if (groupFilter !== 'all' && groupFilter !== group.id) continue
    const matched = (group.bots || []).filter((b) => botMatchesFilter(b, state, group.name))
    if (matched.length === 0) continue
    sections.push({
      id: group.id,
      groupId: group.groupId || null,
      name: group.name,
      icon: group.icon || '👥',
      kind: 'group',
      source: group.source || 'custom',
      host: group.host || 'local',
      folder: group.folder || null,
      folderWorkspaceId: group.folderWorkspaceId || null,
      canOpenGroupChat: Boolean(group.canOpenGroupChat),
      latestPreview: group.latestPreview || null,
      latestAuthor: group.latestAuthor || null,
      lastActivityAt: group.lastActivityAt ?? null,
      bots: matched,
      waitingCount: matched.filter((b) => b.status === 'waiting').length,
      workingCount: matched.filter((b) => b.status === 'working').length
    })
  }

  if (groupFilter === 'all' || groupFilter === 'solo-bots') {
    const soloMatched = (snapshot.soloBots || []).filter((b) => botMatchesFilter(b, state, '独立 Bot'))
    if (soloMatched.length > 0) {
      sections.push({
        id: 'solo-bots',
        name: '独立 Bot',
        icon: '🤖',
        kind: 'solo',
        bots: soloMatched,
        waitingCount: soloMatched.filter((b) => b.status === 'waiting').length,
        workingCount: soloMatched.filter((b) => b.status === 'working').length
      })
    }
  }

  const order = Array.isArray(state?.groupOrder) ? state.groupOrder : []
  if (order.length > 0 && sections.length > 1) {
    const rank = new Map(order.map((id, idx) => [id, idx]))
    sections.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER
      const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER
      return ra - rb
    })
  }

  return sections
}

export function getBotGroupTags(bot, snapshot) {
  const tags = []
  const allGroups = snapshot?.groups || snapshot?.teams || []
  const byId = new Map(allGroups.map((g) => [g.id, g]))
  if (bot.customGroupId && byId.has(bot.customGroupId)) {
    const g = byId.get(bot.customGroupId)
    tags.push({ id: g.id, name: g.name, source: 'custom' })
  }
  const nativeIds = Array.isArray(bot.nativeGroupIds) ? bot.nativeGroupIds : []
  for (const nid of nativeIds) {
    const g = byId.get(nid)
    if (g) tags.push({ id: g.id, name: g.name, source: 'db' })
  }
  if (tags.length === 0 && bot.groupId && byId.has(bot.groupId)) {
    const g = byId.get(bot.groupId)
    tags.push({ id: g.id, name: g.name, source: g.source || 'custom' })
  }
  return tags
}

export function getFilteredUniqueBots(snapshot, state) {
  if (!snapshot) return []
  const groupFilter = state.groupFilter || 'all'
  const allGroups = snapshot.groups || snapshot.teams || []
  const soloSet = new Set((snapshot.soloBots || []).map((b) => getBotMemberKey(b)))

  const groupNamesByBot = new Map()
  for (const g of allGroups) {
    for (const b of g.bots || []) {
      const k = getBotMemberKey(b)
      const list = groupNamesByBot.get(k) || []
      list.push(g.name)
      groupNamesByBot.set(k, list)
    }
  }

  let candidates
  if (groupFilter === 'solo-bots') {
    candidates = getAllBotsFromSnapshot(snapshot).filter((b) => soloSet.has(getBotMemberKey(b)))
  } else if (groupFilter !== 'all') {
    const targetGroup = allGroups.find((g) => g.id === groupFilter)
    candidates = targetGroup ? [...(targetGroup.bots || [])] : []
  } else {
    candidates = getAllBotsFromSnapshot(snapshot)
  }

  const seen = new Set()
  const unique = []
  for (const bot of candidates) {
    const key = getBotMemberKey(bot)
    if (seen.has(key)) continue
    seen.add(key)
    const gNames = (groupNamesByBot.get(key) || []).join(' ') || (soloSet.has(key) ? '独立 Bot' : '')
    if (botMatchesFilter(bot, state, gNames)) {
      unique.push(bot)
    }
  }
  return unique
}

export function paginateList(items, page = 1, pageSize = 10) {
  const safeSize = PAGE_SIZE_OPTIONS.includes(Number(pageSize)) ? Number(pageSize) : 10
  const total = Array.isArray(items) ? items.length : 0
  const totalPages = Math.max(1, Math.ceil(total / safeSize))
  const safePage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages)
  const startIndex = (safePage - 1) * safeSize
  const pageItems = Array.isArray(items) ? items.slice(startIndex, startIndex + safeSize) : []
  return {
    items: pageItems,
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages,
    startIndex
  }
}

function botStatusLabel(bot) {
  if (bot.hostUnreachable) return '节点离线'
  if (bot.isRemote && !bot.folderWorkspaceId) return '待同步'
  return STATUS_LABELS[bot.status] || bot.status
}

function botStatusTone(bot) {
  if (bot.hostUnreachable) return 'offline'
  return bot.status || 'idle'
}

function resolveBotTaskText(bot) {
  if (typeof bot.taskSummary === 'string' && bot.taskSummary.trim()) {
    return bot.taskSummary.trim()
  }
  if (bot.hostUnreachable) return '节点暂时不可达'
  if (bot.status === 'paused') return '已暂停运行'
  if (bot.status === 'waiting') return '等待你的确认'
  if (bot.status === 'working') return '正在处理任务'
  return bot.specialty || bot.agent || '暂无进行中的任务'
}

export function shortHostBadge(hostLabel) {
  if (!hostLabel) return '远端'
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostLabel)) {
    const parts = hostLabel.split('.')
    return `.${parts[3]}`
  }
  return hostLabel.length > 8 ? `${hostLabel.slice(0, 7)}…` : hostLabel
}

function renderGroupStackedAvatarsHtml(section, state) {
  const previewBots = (section.bots || []).slice(0, 3)
  if (previewBots.length === 0) {
    return `<span class="group-icon">${escapeHtml(section.icon || '👥')}</span>`
  }
  let html = '<div class="group-stack-av">'
  for (const bot of previewBots) {
    const avatarBg = bot.avatarColor || bot.accentColor
    const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)
    html += `<div class="mini-av" style="background:${escapeHtml(avatarBg)}">${avatarInner}</div>`
  }
  html += '</div>'
  return html
}

function buildGroupSummaryText(section) {
  if (section.latestPreview) {
    const prefix = section.latestAuthor ? `${section.latestAuthor}：` : ''
    return `${prefix}${section.latestPreview}`
  }
  const parts = []
  if (section.waitingCount > 0) parts.push(`${section.waitingCount} 等你`)
  if (section.workingCount > 0) parts.push(`${section.workingCount} 运行`)
  if (parts.length > 0) return parts.join(' · ')
  const names = (section.bots || []).map((b) => b.name).join('、')
  return names ? `成员：${names}` : '点击进入群聊'
}

function renderEmptyStateHtml(state) {
  if (state.loading && !state.snapshot) {
    return '<div class="empty-state">正在加载 Bot 列表…</div>'
  }
  if (!state.snapshot || state.snapshot.rosterError) {
    const message = state.snapshot?.rosterError?.message || '读取 Bot 列表失败，请稍后刷新。'
    return `<div class="empty-state">${escapeHtml(message)}</div>`
  }
  const host = state.snapshot?.hosts?.find((h) => h.id === state.hostFilter)
  if (host?.unreachable) {
    return `<div class="empty-state">节点 ${escapeHtml(host.label)} 离线或不可达，请检查连接后刷新。</div>`
  }
  if (state.snapshot.counts?.all === 0) {
    return state.snapshot.unreachableHosts?.length
      ? '<div class="empty-state">有节点离线或不可达，请检查连接后刷新。</div>'
      : '<div class="empty-state">暂无 Bot。请在 Orca 中创建 Bot 后刷新。</div>'
  }
  return '<div class="empty-state">没有匹配的 Bot</div>'
}

export function renderTableViewHtml(bots, state) {
  if (!bots || bots.length === 0) {
    return renderEmptyStateHtml(state)
  }

  const paged = paginateList(bots, state.page, state.pageSize)
  let html = '<div class="list-view-wrap">'

  // 宽/中屏完整八列表格（含居中的连续序号列）
  html += '<div class="table-wrap">'
  html += '<table class="bot-table">'
  html += '<thead><tr>'
  html += '<th class="col-seq">序号</th>'
  html += '<th class="col-member">成员</th>'
  html += '<th class="col-status">状态</th>'
  html += '<th class="col-task">当前动态</th>'
  html += '<th class="col-groups">群组 / 群聊</th>'
  html += '<th class="col-host">节点</th>'
  html += '<th class="col-chats">会话</th>'
  html += '<th class="col-action">操作</th>'
  html += '</tr></thead><tbody>'

  paged.items.forEach((bot, idx) => {
    const seq = String(paged.startIndex + idx + 1).padStart(2, '0')
    const sel = bot.id === state.selectedBotId && bot.host === state.selectedBotHost ? 'selected' : ''
    const paused = bot.status === 'paused' ? 'paused-card' : ''
    const tone = botStatusTone(bot)
    const statusText = botStatusLabel(bot)
    const taskText = resolveBotTaskText(bot)
    const avatarBg = bot.avatarColor || bot.accentColor
    const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)
    const tags = getBotGroupTags(bot, state.snapshot)
    const openTip = escapeHtml(botOpenError(bot) || bot.specialty || bot.name)

    html += `<tr class="bot-table-row ${sel} ${paused}" data-open-bot="${escapeHtml(bot.id)}" data-target-type="bot" data-bot-host="${escapeHtml(bot.host)}" title="${openTip}">`
    html += `<td class="col-seq">${seq}</td>`
    html += `<td class="col-member"><div class="tbl-member">`
    html += `<div class="avatar-circle sm" style="background:${escapeHtml(avatarBg)}">${avatarInner}<span class="status-dot-ring ${escapeHtml(tone)}"></span></div>`
    html += `<div class="tbl-member-info"><span class="tbl-name">${escapeHtml(bot.name)}</span>`
    if (bot.roleLabel) {
      html += `<span class="role-badge">${escapeHtml(bot.roleLabel)}</span>`
    }
    html += `</div></div></td>`
    html += `<td class="col-status"><span class="status-pill-inline ${escapeHtml(tone)}"><span class="dot ${escapeHtml(tone)}"></span>${escapeHtml(statusText)}</span></td>`
    html += `<td class="col-task"><div class="tbl-task" title="${escapeHtml(taskText)}">${escapeHtml(taskText)}</div></td>`
    html += `<td class="col-groups"><div class="tbl-group-tags">`
    if (tags.length > 0) {
      for (const tag of tags.slice(0, 2)) {
        html += `<span class="grp-tag ${tag.source === 'db' ? 'native' : 'custom'}" title="${escapeHtml(tag.name)}">${escapeHtml(tag.name)}</span>`
      }
      if (tags.length > 2) {
        html += `<span class="grp-tag more">+${tags.length - 2}</span>`
      }
    } else {
      html += `<span class="grp-tag solo">独立</span>`
    }
    html += `</div></td>`
    html += `<td class="col-host"><span class="host-pill ${bot.isRemote ? 'remote' : 'local'}${bot.hostUnreachable ? ' offline' : ''}" title="${escapeHtml(bot.hostLabel || '本机')}">${escapeHtml(bot.isRemote ? shortHostBadge(bot.hostLabel) : '本机')}</span></td>`
    const isChatsOpen = state.expandedChatsBot && state.expandedChatsBot.id === bot.id && state.expandedChatsBot.host === bot.host
    html += `<td class="col-chats"><button type="button" class="chats-trigger-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="查看历史会话">${bot.chatsCount} 会话 ${isChatsOpen ? '▴' : '▾'}</button></td>`
    html += `<td class="col-action"><button type="button" class="enter-bot-btn" data-open-bot-btn="${escapeHtml(bot.id)}">进入对话</button></td>`
    html += `</tr>`
  })

  html += '</tbody></table></div>'

  // 窄屏（< 640px）紧凑双行列表，保留序号、头像、状态、动态、会话入口与进入对话
  html += '<div class="compact-list bot-list">'
  paged.items.forEach((bot, idx) => {
    const seq = String(paged.startIndex + idx + 1).padStart(2, '0')
    const sel = bot.id === state.selectedBotId && bot.host === state.selectedBotHost ? 'selected' : ''
    const paused = bot.status === 'paused' ? 'paused-card' : ''
    const tone = botStatusTone(bot)
    const statusText = botStatusLabel(bot)
    const taskText = resolveBotTaskText(bot)
    const avatarBg = bot.avatarColor || bot.accentColor
    const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)
    const openTip = escapeHtml(botOpenError(bot) || bot.specialty || bot.name)

    html += `<div class="bot-row ${sel} ${paused}" data-open-bot="${escapeHtml(bot.id)}" data-target-type="bot" data-bot-host="${escapeHtml(bot.host)}" title="${openTip}">`
    html += `<div class="row-seq">${seq}</div>`
    html += `<div class="row-avatar avatar-circle sm" style="background:${escapeHtml(avatarBg)}">${avatarInner}<span class="status-dot-ring ${escapeHtml(tone)}"></span></div>`
    html += `<div class="row-main">`
    html += `<div class="row-top">`
    html += `<span class="row-name">${escapeHtml(bot.name)}</span>`
    if (bot.roleLabel) {
      html += `<span class="role-badge">${escapeHtml(bot.roleLabel)}</span>`
    }
    html += `<span class="row-status-text ${escapeHtml(tone)}"><span class="dot ${escapeHtml(tone)}"></span>${escapeHtml(statusText)}</span>`
    html += `</div>`
    html += `<div class="row-desc" title="${escapeHtml(taskText)}">${escapeHtml(taskText)}</div>`
    html += `<div class="row-foot">`
    html += `<span class="row-host ${bot.isRemote ? 'remote' : 'local'}">${escapeHtml(bot.isRemote ? shortHostBadge(bot.hostLabel) : '本机节点')}</span>`
    html += `<div class="row-foot-actions">`
    const isChatsOpen = state.expandedChatsBot && state.expandedChatsBot.id === bot.id && state.expandedChatsBot.host === bot.host
    html += `<button type="button" class="row-chats-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="查看历史会话">${bot.chatsCount} 会话 ${isChatsOpen ? '▴' : '▾'}</button>`
    html += `<span class="row-enter-link">进入对话</span>`
    html += `</div></div></div></div>`
  })
  html += '</div>'

  // 分页栏（默认 10 条/页，提供 10/20/50 条/页）
  html += '<div class="pagination-bar">'
  html += `<span class="pagination-info">共 ${paged.total} 个成员 · 第 <strong class="page-num-black">${paged.page}</strong> / <strong class="page-num-black">${paged.totalPages}</strong> 页</span>`
  html += '<div class="pagination-controls">'
  html += '<div class="select-wrap sm"><select class="page-size-select" data-page-size="1" aria-label="每页条数">'
  for (const size of PAGE_SIZE_OPTIONS) {
    html += `<option value="${size}"${paged.pageSize === size ? ' selected' : ''}>${size} 条/页</option>`
  }
  html += '</select></div>'
  html += `<button type="button" class="page-btn" data-page-nav="${paged.page - 1}"${paged.page <= 1 ? ' disabled' : ''}>上一页</button>`
  html += `<button type="button" class="page-btn" data-page-nav="${paged.page + 1}"${paged.page >= paged.totalPages ? ' disabled' : ''}>下一页</button>`
  html += '</div></div>'

  html += '</div>'
  return html
}

export function renderSectionsHtml(sections, state) {
  if (state.loading && !state.snapshot) {
    return '<div class="empty-state">正在加载 Bot 列表…</div>'
  }

  // 列表视图：按唯一 Bot 去重并分页渲染（同时保留分组快捷提示）
  if (state.view === 'list') {
    const uniqueBots = getFilteredUniqueBots(state.snapshot, state)
    if (!sections.length && uniqueBots.length === 0) {
      return renderEmptyStateHtml(state)
    }
    let listOut = ''
    const nativeSections = (sections || []).filter((s) => s.kind === 'group' && (s.source === 'db' || s.canOpenGroupChat))
    if (nativeSections.length > 0) {
      listOut += '<div class="list-native-groups">'
      for (const section of nativeSections) {
        const groupSelected = state.selectedGroupId === section.id ? 'selected' : ''
        const summaryText = buildGroupSummaryText(section)
        const openTitle = section.canOpenGroupChat
          ? escapeHtml(`点击进入「${section.name}」群聊`)
          : escapeHtml(`「${section.name}」暂未关联本机群聊工作区，请从左侧边栏打开`)
        const actionTagHtml = section.canOpenGroupChat
          ? '<span class="enter-chat-tag">进群聊 ↗</span>'
          : '<span class="enter-chat-tag sidebar-hint-tag">左侧栏打开</span>'
        listOut += `<div class="group-header-a ${groupSelected}">`
        listOut += `<button type="button" class="group-collapse-btn" data-toggle-group="${escapeHtml(section.id)}" aria-expanded="true" title="原生群聊">▾</button>`
        listOut += `<button type="button" class="group-open-area" data-open-group="${escapeHtml(section.id)}" data-target-type="group" title="${openTitle}">`
        listOut += `<div class="group-open-left">${renderGroupStackedAvatarsHtml(section, state)}`
        listOut += `<div class="group-text-col"><div class="group-name-line"><span class="group-name">${escapeHtml(section.name)}</span><span class="group-count">${section.bots.length}</span></div>`
        listOut += `<div class="group-preview" title="${escapeHtml(summaryText)}">${escapeHtml(summaryText)}</div></div></div>`
        listOut += `${actionTagHtml}</button></div>`
      }
      listOut += '</div>'
    }
    listOut += renderTableViewHtml(uniqueBots, state)
    return listOut
  }

  if (!sections.length) {
    return renderEmptyStateHtml(state)
  }

  let html = ''
  for (const section of sections) {
    const isCollapsed = Boolean(state.collapsed[section.id])
    html += `<div class="group-block ${isCollapsed ? 'collapsed' : ''}" data-group="${escapeHtml(section.id)}">`

    if (section.kind === 'group' && (section.source === 'db' || section.canOpenGroupChat)) {
      const groupSelected = state.selectedGroupId === section.id ? 'selected' : ''
      const summaryText = buildGroupSummaryText(section)
      const openTitle = section.canOpenGroupChat
        ? escapeHtml(`点击进入「${section.name}」群聊`)
        : escapeHtml(`「${section.name}」暂未关联本机群聊工作区，请从左侧边栏打开`)
      const actionTagHtml = section.canOpenGroupChat
        ? '<span class="enter-chat-tag">进群聊 ↗</span>'
        : '<span class="enter-chat-tag sidebar-hint-tag">左侧栏打开</span>'
      const caretChar = isCollapsed ? '▸' : '▾'
      html += `<div class="group-header-a ${groupSelected}">`
      html += `<span class="group-drag-handle" draggable="true" data-drag-group="${escapeHtml(section.id)}" title="拖动调整分组顺序" aria-label="拖动调整分组顺序">⋮⋮</span>`
      html += `<button type="button" class="group-collapse-btn" data-toggle-group="${escapeHtml(section.id)}" aria-expanded="${isCollapsed ? 'false' : 'true'}" title="折叠 / 展开群成员">${caretChar}</button>`
      html += `<button type="button" class="group-open-area" data-open-group="${escapeHtml(section.id)}" data-target-type="group" title="${openTitle}">`
      html += `<div class="group-open-left">`
      html += renderGroupStackedAvatarsHtml(section, state)
      html += `<div class="group-text-col">`
      html += `<div class="group-name-line">`
      html += `<span class="group-name">${escapeHtml(section.name)}</span>`
      html += `<span class="group-source-pill native">原生群聊</span>`
      html += `<span class="group-count">${section.bots.length}</span>`
      if (section.waitingCount > 0) {
        html += `<span class="mini-badge waiting"><span class="dot waiting"></span>${section.waitingCount} 等你</span>`
      }
      if (section.workingCount > 0) {
        html += `<span class="mini-badge working"><span class="dot working"></span>${section.workingCount} 运行</span>`
      }
      html += `</div>`
      html += `<div class="group-preview" title="${escapeHtml(summaryText)}">${escapeHtml(summaryText)}</div>`
      html += `</div></div>`
      html += actionTagHtml
      html += `</button></div>`
    } else {
      html += `<div class="group-header" data-toggle-group="${escapeHtml(section.id)}">`
      html += `<div class="group-left">`
      html += `<span class="group-drag-handle inline" draggable="true" data-drag-group="${escapeHtml(section.id)}" title="拖动调整分组顺序" aria-label="拖动调整分组顺序">⋮⋮</span>`
      html += `<span class="chev">▾</span>`
      html += `<span class="group-icon">${escapeHtml(section.icon)}</span>`
      html += `<span class="group-name">${escapeHtml(section.name)}</span>`
      if (section.kind === 'group') {
        html += `<span class="group-source-pill custom">自定义</span>`
      }
      html += `<span class="group-count">${section.bots.length}</span>`
      html += `</div>`
      html += `<div class="group-badges">`
      if (section.waitingCount > 0) {
        html += `<span class="mini-badge waiting"><span class="dot waiting"></span>${section.waitingCount} 等你</span>`
      }
      if (section.workingCount > 0) {
        html += `<span class="mini-badge working"><span class="dot working"></span>${section.workingCount} 运行</span>`
      }
      html += `</div></div>`
    }

    html += `<div class="bot-container bot-grid">`
    for (const bot of section.bots) {
      const sel = bot.id === state.selectedBotId && bot.host === state.selectedBotHost ? 'selected' : ''
      const paused = bot.status === 'paused' ? 'paused-card' : ''
      const tone = botStatusTone(bot)
      const statusText = botStatusLabel(bot)
      const taskText = resolveBotTaskText(bot)
      const titleAttr = escapeHtml(botOpenError(bot) || `${bot.name}${bot.specialty ? '：' + bot.specialty : ''}`)
      const avatarBg = bot.avatarColor || bot.accentColor
      const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)

      html += `<div class="bot-card ${sel} ${paused}" data-open-bot="${escapeHtml(bot.id)}" data-target-type="bot" data-bot-host="${escapeHtml(bot.host)}" title="${titleAttr}">`
      html += `<div class="card-top">`
      html += `<div class="avatar-wrap">`
      html += `<div class="avatar-box avatar-circle" style="background:${escapeHtml(avatarBg)}">${avatarInner}</div>`
      html += `<span class="status-badge-dot ${escapeHtml(tone)}"></span>`
      html += `</div>`
      html += `<div class="card-head-info">`
      html += `<div class="card-name-row">`
      html += `<div class="card-name"><span>${escapeHtml(bot.name)}</span></div>`
      if (bot.roleLabel) {
        html += `<span class="role-badge">${escapeHtml(bot.roleLabel)}</span>`
      }
      html += `</div>`
      html += `<div class="card-sub-row">`
      html += `<span class="card-meta ${escapeHtml(tone)}"><span class="dot ${escapeHtml(tone)}"></span>${escapeHtml(statusText)}</span>`
      if (bot.isRemote) {
        html += `<span class="remote-tag" title="远端节点：${escapeHtml(bot.hostLabel)}">${escapeHtml(shortHostBadge(bot.hostLabel))}</span>`
      }
      html += `</div>`
      html += `</div>`
      html += `</div>`
      html += `<div class="card-task" title="${escapeHtml(taskText)}">${escapeHtml(taskText)}</div>`
      const isChatsOpen = state.expandedChatsBot && state.expandedChatsBot.id === bot.id && state.expandedChatsBot.host === bot.host
      html += `<div class="card-foot">`
      html += `<button type="button" class="chat-count-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="展开 ${bot.chatsCount} 个会话">${bot.chatsCount} 会话 ${isChatsOpen ? '▴' : '▾'}</button>`
      html += `<span class="card-enter-hint">进入对话 →</span>`
      html += `</div>`
      html += `</div>`
    }
    html += `</div>`
    html += `</div>`
  }
  return html
}

export function renderStatusPillsHtml(counts, activeStatus) {
  const c = counts || { all: '—', waiting: '—', working: '—', idle: '—', paused: '—' }
  const defs = [
    { key: 'all', label: `全部 ${c.all}`, dot: '' },
    { key: 'waiting', label: `等你 ${c.waiting}`, dot: 'waiting' },
    { key: 'working', label: `工作中 ${c.working}`, dot: 'working' },
    { key: 'idle', label: `空闲 ${c.idle}`, dot: 'idle' },
    { key: 'paused', label: `暂停 ${c.paused}`, dot: 'paused' }
  ]
  return defs
    .map((d) => {
      const active = activeStatus === d.key ? 'active' : ''
      const dotHtml = d.dot ? `<span class="dot ${d.dot}"></span>` : ''
      return `<button type="button" class="pill ${active}" data-status="${d.key}">${dotHtml}${escapeHtml(d.label)}</button>`
    })
    .join('')
}

export function renderHostOptionsHtml(hosts, activeHost) {
  const options = [`<option value="all"${activeHost === 'all' ? ' selected' : ''}>全部节点</option>`]
  for (const h of hosts || []) {
    const selected = activeHost === h.id ? ' selected' : ''
    options.push(
      `<option value="${escapeHtml(h.id)}"${selected}>${escapeHtml(h.label)} (${h.count})${h.unreachable ? ' · 离线' : ''}</option>`
    )
  }
  return options.join('')
}

export function renderGroupFilterOptionsHtml(snapshot, activeGroupFilter = 'all') {
  const options = [`<option value="all"${activeGroupFilter === 'all' ? ' selected' : ''}>全部群组</option>`]
  const groups = snapshot?.groups || []
  const custom = groups.filter((g) => g.source === 'custom')
  const native = groups.filter((g) => g.source === 'db')
  for (const g of custom) {
    const sel = activeGroupFilter === g.id ? ' selected' : ''
    options.push(`<option value="${escapeHtml(g.id)}"${sel}>${escapeHtml(g.name)} (${(g.bots || []).length})</option>`)
  }
  for (const g of native) {
    const sel = activeGroupFilter === g.id ? ' selected' : ''
    options.push(`<option value="${escapeHtml(g.id)}"${sel}>[群聊] ${escapeHtml(g.name)} (${(g.bots || []).length})</option>`)
  }
  if ((snapshot?.soloBots || []).length > 0) {
    const sel = activeGroupFilter === 'solo-bots' ? ' selected' : ''
    options.push(`<option value="solo-bots"${sel}>独立 Bot (${snapshot.soloBots.length})</option>`)
  }
  return options.join('')
}

export function renderChatsDrawerHtml(state) {
  if (!state.expandedChatsBot) return ''
  const bot = state.expandedChatsBot
  const headAvatar = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, true)
  let html = `<div class="chats-drawer-head">`
  html += `<div class="chats-head-left"><span class="chats-head-av">${headAvatar}</span><span class="chats-head-title">${escapeHtml(bot.name)} · 会话列表</span></div>`
  html += `<button type="button" class="ghost-btn" data-close-chats="1">关闭</button>`
  html += `</div>`

  if (bot.isRemote) {
    html += `<div class="chats-remote-note">点击卡片可在本机打开远端主工作区；点击下方历史会话将在远端节点 ${escapeHtml(bot.hostLabel || bot.host)} 窗口聚焦对应会话。</div>`
  }

  html += `<div class="chats-drawer-body">`
  if (state.expandedChatsLoading) {
    html += `<div class="empty-state" style="padding:14px;">正在拉取会话…</div>`
    html += `</div>`
    return html
  }
  if (state.expandedChatsError) {
    html += `<div class="empty-state" style="padding:14px;">${escapeHtml(state.expandedChatsError)}</div>`
    html += `</div>`
    return html
  }
  const visibleChats = (state.expandedChats || []).filter((chat) => chat && !isGroupMemberProxySessionId(chat.id))
  if (!visibleChats.length) {
    html += `<div class="empty-state" style="padding:14px;">暂无可用会话</div>`
    html += `</div>`
    return html
  }

  for (const chat of visibleChats) {
    const preview = chat.lastSaid || chat.lastAsked || ''
    html += `<div class="chat-item" data-open-chat-id="${escapeHtml(chat.id)}" data-target-type="chat">`
    html += `<div class="chat-item-top">`
    html += `<span class="chat-item-title">${escapeHtml(chat.title)}</span>`
    html += `<div class="chat-item-tags">`
    if (chat.home) html += `<span class="chat-home-tag">Home</span>`
    html += `<span class="chat-open-arrow">进入 →</span>`
    html += `</div></div>`
    if (preview) {
      html += `<div class="chat-item-preview">${escapeHtml(preview.slice(0, 76))}</div>`
    }
    html += `</div>`
  }
  html += `</div>`
  return html
}

export function renderManagerHtml(
  draftGroups,
  allBots,
  snapshot,
  avatarCache,
  activeDraftGroupId = null,
  confirmDeleteId = null,
  memberFilter = 'all'
) {
  const dbGroups = (snapshot?.nativeGroups || snapshot?.groups || snapshot?.teams || []).filter((g) => g.source === 'db')
  const safeDrafts = Array.isArray(draftGroups) ? draftGroups : []
  const safeBots = Array.isArray(allBots) ? allBots : []
  const selectedId =
    safeDrafts.some((g) => g.id === activeDraftGroupId)
      ? activeDraftGroupId
      : safeDrafts[0]?.id || null

  // 预先构建每个成员当前所属的自定义分组映射，便于在右侧明确标出「原属：xxx」
  const ownerGroupByBot = new Map()
  for (const g of safeDrafts) {
    for (const bot of safeBots) {
      const mKey = getBotMemberKey(bot)
      if ((g.botIds || []).includes(mKey) || (g.botIds || []).includes(bot.id)) {
        ownerGroupByBot.set(mKey, g)
      }
    }
  }

  let html = '<div class="manager-grid">'

  // 左栏：自定义分组列表（含快捷新建）+ Orca 原生群聊（只读）
  html += '<aside class="manager-sidebar">'
  html += `<div class="manager-side-head"><span class="manager-section-label">自定义分组 (${safeDrafts.length})</span></div>`
  html += '<div class="manager-inline-create">'
  html += '<input type="text" class="manager-create-input" data-mgr-new-name="1" placeholder="输入新分组名称…" autocomplete="off" />'
  html += '<button type="button" class="primary-btn sm" data-mgr-add="1">+ 新建</button>'
  html += '</div>'

  if (safeDrafts.length === 0) {
    html += '<div class="manager-empty-tip">暂无自定义分组，可在上方输入名称新建。</div>'
  } else {
    html += '<div class="manager-nav-list">'
    for (const group of safeDrafts) {
      const active = group.id === selectedId ? 'active' : ''
      const count = safeBots.filter((bot) => {
        const mKey = getBotMemberKey(bot)
        return (group.botIds || []).includes(mKey) || (group.botIds || []).includes(bot.id)
      }).length
      html += `<button type="button" class="manager-nav-item ${active}" data-mgr-select="${escapeHtml(group.id)}">`
      html += `<span class="manager-nav-left"><span class="manager-nav-icon">${escapeHtml(group.icon || '👥')}</span><span class="manager-nav-name">${escapeHtml(group.name || '未命名分组')}</span></span>`
      html += `<span class="manager-nav-count">${count}</span>`
      html += `</button>`
    }
    html += '</div>'
  }

  if (dbGroups.length > 0) {
    html += '<div class="manager-divider"></div>'
    html += `<div class="manager-side-head"><span class="manager-section-label">Orca 已有群组 (${dbGroups.length})</span><span class="manager-ro-hint">只读同步</span></div>`
    html += '<div class="manager-readonly-list">'
    for (const g of dbGroups) {
      const names = (g.bots || []).map((b) => b.name).join('、') || '暂无成员'
      html += `<div class="manager-readonly-card">`
      html += `<div class="manager-readonly-head"><span class="manager-ro-title">${escapeHtml(g.icon || '👥')} ${escapeHtml(g.name)}</span><span class="manager-source-tag">${(g.bots || []).length} 人</span></div>`
      html += `<div class="manager-readonly-members" title="${escapeHtml(names)}">${escapeHtml(names)}</div>`
      html += `</div>`
    }
    html += '</div>'
  }
  html += '</aside>'

  // 右栏：当前选中自定义分组详情与成员可视化分配
  html += '<div class="manager-detail">'
  const activeGroup = safeDrafts.find((g) => g.id === selectedId)
  if (!activeGroup) {
    html += '<div class="manager-detail-empty">'
    html += '<div class="manager-detail-empty-title">还没有选中的自定义分组</div>'
    html += '<div class="manager-detail-empty-desc">在左侧输入名称新建分组后，即可在这里快速勾选分配 Bot 成员。</div>'
    html += '</div>'
  } else {
    const selectedCount = safeBots.filter((bot) => {
      const mKey = getBotMemberKey(bot)
      return (activeGroup.botIds || []).includes(mKey) || (activeGroup.botIds || []).includes(bot.id)
    }).length

    html += `<div class="manager-editor" data-mgr-group="${escapeHtml(activeGroup.id)}">`

    // 基础信息行
    html += `<div class="manager-editor-top">`
    html += `<div class="manager-field-group">`
    html += `<input class="manager-icon-input" data-mgr-icon="${escapeHtml(activeGroup.id)}" value="${escapeHtml(activeGroup.icon)}" maxlength="4" aria-label="群组图标" title="点击修改图标" />`
    html += `<input class="manager-name-input" data-mgr-name="${escapeHtml(activeGroup.id)}" value="${escapeHtml(activeGroup.name)}" placeholder="输入群组名称" aria-label="群组名称" />`
    html += `</div>`
    html += `<div class="manager-editor-actions">`
    if (confirmDeleteId === activeGroup.id) {
      html += `<span class="manager-del-tip">删除后成员将保留：</span>`
      html += `<button type="button" class="danger-solid-btn" data-mgr-delete-confirm="${escapeHtml(activeGroup.id)}">确认删除</button>`
      html += `<button type="button" class="ghost-btn" data-mgr-delete-cancel="1">取消</button>`
    } else {
      html += `<button type="button" class="danger-btn" data-mgr-delete="${escapeHtml(activeGroup.id)}">删除分组</button>`
    }
    html += `</div></div>`

    // 成员分配工具栏（计数 + 筛选胶囊）
    html += `<div class="manager-members-bar">`
    html += `<div class="manager-members-title">成员分配 <span class="manager-members-count">已选 ${selectedCount} / ${safeBots.length}</span></div>`
    html += `<div class="manager-filter-tabs" role="tablist">`
    const filterTabs = [
      { key: 'all', label: '全部' },
      { key: 'assigned', label: `本组 (${selectedCount})` },
      { key: 'unassigned', label: '未分组' }
    ]
    for (const tab of filterTabs) {
      const isAct = memberFilter === tab.key ? 'active' : ''
      html += `<button type="button" class="mgr-tab-btn ${isAct}" data-mgr-filter="${tab.key}">${escapeHtml(tab.label)}</button>`
    }
    html += `</div></div>`

    // 成员卡片列表（当前本组成员优先排前，一目了然）
    const filteredBots = safeBots.filter((bot) => {
      const mKey = getBotMemberKey(bot)
      const owner = ownerGroupByBot.get(mKey)
      if (memberFilter === 'assigned') return owner?.id === activeGroup.id
      if (memberFilter === 'unassigned') return !owner
      return true
    })

    if (filteredBots.length === 0) {
      html += '<div class="manager-empty-tip" style="padding:24px 12px;">当前筛选下没有成员。</div>'
    } else {
      html += `<div class="member-chips manager-member-grid">`
      for (const bot of filteredBots) {
        const memberKey = getBotMemberKey(bot)
        const owner = ownerGroupByBot.get(memberKey)
        const assigned = owner?.id === activeGroup.id
        const inOtherGroup = owner && owner.id !== activeGroup.id ? owner : null
        const avatarBg = bot.avatarColor || bot.accentColor
        const avatarInner = renderAvatarInnerHtml(bot, snapshot, avatarCache, false)
        const titleHint = assigned
          ? '点击从本组移出'
          : inOtherGroup
            ? `当前在「${inOtherGroup.name}」，点击移入本组`
            : '点击加入本组'

        html += `<button type="button" class="mgr-member-card member-chip${assigned ? ' assigned' : ''}${inOtherGroup ? ' other-group' : ''}" data-mgr-toggle-bot="${escapeHtml(activeGroup.id)}::${escapeHtml(memberKey)}" title="${escapeHtml(titleHint)}">`
        html += `<span class="mgr-check ${assigned ? 'checked' : ''}" aria-hidden="true">${assigned ? '✓' : ''}</span>`
        html += `<span class="mgr-member-av" style="background:${escapeHtml(avatarBg)}">${avatarInner}</span>`
        html += `<span class="mgr-member-info">`
        html += `<span class="mgr-member-name-line"><span class="mgr-member-name">${escapeHtml(bot.name)}</span>`
        if (bot.roleLabel) {
          html += `<span class="role-badge sm">${escapeHtml(bot.roleLabel)}</span>`
        }
        html += `</span>`
        if (assigned) {
          html += `<span class="mgr-member-belong current">已在本组</span>`
        } else if (inOtherGroup) {
          html += `<span class="mgr-member-belong moved">当前在「${escapeHtml(inOtherGroup.name)}」</span>`
        } else {
          html += `<span class="mgr-member-belong none">未分组</span>`
        }
        html += `</span>`
        html += `</button>`
      }
      html += `</div>`
    }

    html += `</div>`
  }
  html += '</div>'

  html += '</div>'
  return html
}
