// Browser frame controller for Bot Command Center HTML panel.
import {
  botOpenError,
  buildListChatsPayload,
  buildOpenChatPayload,
  buildOpenGroupChatPayload,
  createInitialPanelState,
  findPanelBot,
  getAllBotsFromSnapshot,
  getBotMemberKey,
  getFilteredUniqueBots,
  getVisibleSections,
  PAGE_SIZE_OPTIONS,
  paginateList,
  renderChatsDrawerHtml,
  renderGroupFilterOptionsHtml,
  renderHostOptionsHtml,
  renderManagerHtml,
  renderSectionsHtml,
  renderStatusPillsHtml,
  reorderGroupIds,
  resolveBotAvatarUrl
} from './panel-core.js'

const STORAGE_VIEW_KEY = 'ui.viewMode'
const STORAGE_COLLAPSED_KEY = 'ui.collapsedGroups'
const STORAGE_PAGE_SIZE_KEY = 'ui.pageSize'
const STORAGE_GROUP_ORDER_KEY = 'ui.groupOrder'

const AVATAR_CHUNK_BYTES = 512 * 1024
const AVATAR_CONCURRENCY = 4
const AVATAR_CACHE_LIMIT = 64

const state = createInitialPanelState('grid')

const elGridBtn = document.getElementById('gridBtn')
const elListBtn = document.getElementById('listBtn')
const elRefreshBtn = document.getElementById('refreshBtn')
const elManagerBtn = document.getElementById('managerBtn')
const elSearchInput = document.getElementById('searchInput')
const elHostSelect = document.getElementById('hostSelect')
const elGroupSelect = document.getElementById('groupSelect')
const elStatusPills = document.getElementById('statusPills')
const elPanelScroll = document.getElementById('panelScroll')
const elChatsDrawer = document.getElementById('chatsDrawer')
const elManagerBackdrop = document.getElementById('managerBackdrop')
const elManagerDirtyBar = document.getElementById('managerDirtyBar')
const elDiscardManagerBtn = document.getElementById('discardManagerBtn')
const elCancelCloseManagerBtn = document.getElementById('cancelCloseManagerBtn')
const elManagerList = document.getElementById('managerList')
const elManagerFooterMeta = document.getElementById('managerFooterMeta')
const elSaveGroupsBtn = document.getElementById('saveGroupsBtn')
const elCancelManagerBtn = document.getElementById('cancelManagerBtn')
const elCloseManagerBtn = document.getElementById('closeManagerBtn')
const elToast = document.getElementById('toast')

let toastTimer = null
let chatsRequestSeq = 0
let chatsAnchorEl = null
let draggingGroupId = null
const openingTargets = new Set()

// 头像按需分块加载状态：LRU 缓存 + 4 路并发队列 + 同键合并 + 失败版本记忆
const avatarLruOrder = []
const avatarInFlight = new Map()
const avatarFailedVersions = new Map()
const avatarQueue = []
let avatarActiveCount = 0

function showToast(message, isError = false) {
  if (!elToast) return
  elToast.textContent = message
  elToast.classList.toggle('error', isError)
  elToast.classList.remove('hidden')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    elToast.classList.add('hidden')
  }, 3200)
}

function persistCollapsed() {
  if (typeof orca === 'undefined' || !orca?.storage) return
  void orca.storage.set(STORAGE_COLLAPSED_KEY, { ...state.collapsed }).catch(() => {})
}

function persistView(view) {
  if (typeof orca === 'undefined' || !orca?.storage) return
  void orca.storage.set(STORAGE_VIEW_KEY, view).catch(() => {})
}

function persistPageSize(size) {
  if (typeof orca === 'undefined' || !orca?.storage) return
  void orca.storage.set(STORAGE_PAGE_SIZE_KEY, size).catch(() => {})
}

function persistGroupOrder() {
  if (typeof orca === 'undefined' || !orca?.storage) return
  void orca.storage.set(STORAGE_GROUP_ORDER_KEY, [...state.groupOrder]).catch(() => {})
}

function botFromCard(card) {
  return findPanelBot(state.snapshot, card?.getAttribute('data-open-bot'), card?.getAttribute('data-bot-host'))
}

function findGroupById(groupId) {
  const groups = [
    ...(state.snapshot?.nativeGroups || []),
    ...(state.snapshot?.groups || state.snapshot?.teams || [])
  ]
  return groups.find((g) => g.id === groupId) || null
}

function setAvatarCacheEntry(key, url, version = null) {
  const prev = state.avatarCache[key]
  if (prev && typeof prev === 'object' && prev.url && prev.url !== url && prev.url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(prev.url)
    } catch {
      // 忽略回收错误
    }
  }
  state.avatarCache[key] = { url, version }
  const idx = avatarLruOrder.indexOf(key)
  if (idx !== -1) avatarLruOrder.splice(idx, 1)
  avatarLruOrder.push(key)

  while (avatarLruOrder.length > AVATAR_CACHE_LIMIT) {
    const oldest = avatarLruOrder.shift()
    if (!oldest) break
    const evicted = state.avatarCache[oldest]
    if (evicted && typeof evicted === 'object' && evicted.url?.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(evicted.url)
      } catch {
        // 忽略回收错误
      }
    }
    delete state.avatarCache[oldest]
  }
}

function mergeAvatarAssets(snapshot) {
  if (!snapshot?.avatarAssets || typeof snapshot.avatarAssets !== 'object') return
  for (const [key, url] of Object.entries(snapshot.avatarAssets)) {
    if (typeof url === 'string' && url.startsWith('data:image/')) {
      setAvatarCacheEntry(key, url, null)
    }
  }
}

function base64ToUint8Array(base64) {
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function patchAvatarDom(avatarKey, url) {
  const nodes = document.querySelectorAll('[data-avatar-key]')
  for (const node of nodes) {
    if (node.getAttribute('data-avatar-key') !== avatarKey) continue
    if (node.tagName === 'IMG') {
      node.setAttribute('src', url)
    } else {
      const mini = node.getAttribute('data-avatar-mini') === '1'
      const img = document.createElement('img')
      img.className = mini ? 'mini-avatar-img' : 'avatar-img'
      img.setAttribute('data-avatar-key', avatarKey)
      const ver = node.getAttribute('data-avatar-version')
      if (ver) img.setAttribute('data-avatar-version', ver)
      img.src = url
      img.alt = node.getAttribute('data-avatar-alt') || ''
      node.replaceWith(img)
    }
  }
}

async function fetchAvatarChunked(avatarKey, expectedVersion) {
  if (typeof orca === 'undefined' || !orca?.plugin) return null
  const chunks = []
  let offset = 0
  let mime = 'image/png'
  let resolvedVersion = expectedVersion || null

  for (let guard = 0; guard < 16; guard += 1) {
    const res = await orca.plugin.request('bots.getAvatarChunk', {
      avatarKey,
      offset,
      length: AVATAR_CHUNK_BYTES
    })
    if (!res?.ok) {
      return null
    }
    if (res.mime) mime = res.mime
    if (res.version) resolvedVersion = res.version
    if (res.chunkBase64) {
      chunks.push(base64ToUint8Array(res.chunkBase64))
    }
    if (res.done || !res.nextOffset || res.nextOffset <= offset) {
      break
    }
    offset = res.nextOffset
  }

  if (chunks.length === 0) return null
  const blob = new Blob(chunks, { type: mime })
  const url = URL.createObjectURL(blob)
  return { url, version: resolvedVersion }
}

function pumpAvatarQueue() {
  while (avatarActiveCount < AVATAR_CONCURRENCY && avatarQueue.length > 0) {
    const task = avatarQueue.shift()
    if (!task) break
    avatarActiveCount += 1
    void (async () => {
      try {
        const result = await fetchAvatarChunked(task.avatarKey, task.version)
        if (result?.url) {
          avatarFailedVersions.delete(task.avatarKey)
          setAvatarCacheEntry(task.avatarKey, result.url, result.version)
          patchAvatarDom(task.avatarKey, result.url)
        } else {
          avatarFailedVersions.set(task.avatarKey, task.version || 'default')
        }
      } catch {
        avatarFailedVersions.set(task.avatarKey, task.version || 'default')
      } finally {
        avatarInFlight.delete(task.dedupeKey)
        avatarActiveCount -= 1
        pumpAvatarQueue()
      }
    })()
  }
}

function scheduleMissingAvatarLoads(snapshot) {
  if (!snapshot || typeof orca === 'undefined' || !orca?.plugin) return
  const allBots = getAllBotsFromSnapshot(snapshot)
  for (const bot of allBots) {
    if (!bot?.avatarKey) continue
    if (resolveBotAvatarUrl(bot, snapshot, state.avatarCache)) continue
    const versionTag = bot.avatarVersion || 'default'
    if (avatarFailedVersions.get(bot.avatarKey) === versionTag) continue
    const dedupeKey = `${bot.avatarKey}::${versionTag}`
    if (avatarInFlight.has(dedupeKey)) continue
    avatarInFlight.set(dedupeKey, true)
    avatarQueue.push({ avatarKey: bot.avatarKey, version: bot.avatarVersion || null, dedupeKey })
  }
  pumpAvatarQueue()
}

// 局部更新：顶部状态胶囊与筛选下拉
function renderHeaderControls() {
  elGridBtn?.classList.toggle('active', state.view === 'grid')
  elListBtn?.classList.toggle('active', state.view === 'list')
  elManagerBtn?.classList.toggle('active', state.managerOpen)

  if (elStatusPills) {
    const unavailable = state.snapshot?.rosterError ||
      (state.snapshot?.counts?.all === 0 && state.snapshot?.unreachableHosts?.length)
    elStatusPills.innerHTML = renderStatusPillsHtml(unavailable ? null : state.snapshot?.counts, state.statusFilter)
  }

  if (elHostSelect) {
    const hostIds = new Set((state.snapshot?.hosts || []).map((h) => h.id))
    if (state.hostFilter !== 'all' && !hostIds.has(state.hostFilter)) {
      state.hostFilter = 'all'
    }
    elHostSelect.innerHTML = renderHostOptionsHtml(state.snapshot?.hosts || [], state.hostFilter)
  }

  if (elGroupSelect) {
    const validGroups = new Set((state.snapshot?.groups || []).map((g) => g.id))
    if ((state.snapshot?.soloBots || []).length > 0) validGroups.add('solo-bots')
    if (state.groupFilter !== 'all' && !validGroups.has(state.groupFilter)) {
      state.groupFilter = 'all'
    }
    elGroupSelect.innerHTML = renderGroupFilterOptionsHtml(state.snapshot, state.groupFilter)
  }
}

// 局部更新：主成员区（保留滚动位置）
function renderMainContent() {
  if (!elPanelScroll) return
  const prevScrollTop = elPanelScroll.scrollTop
  if (state.view === 'list' && state.snapshot) {
    const uniqueBots = getFilteredUniqueBots(state.snapshot, state)
    const paged = paginateList(uniqueBots, state.page, state.pageSize)
    state.page = paged.page
  }
  const sections = getVisibleSections(state.snapshot, state)
  elPanelScroll.innerHTML = renderSectionsHtml(sections, state)
  elPanelScroll.scrollTop = prevScrollTop
}

function findChatsAnchorButton(bot) {
  if (chatsAnchorEl && chatsAnchorEl.isConnected) return chatsAnchorEl
  if (!bot || !elPanelScroll) return null
  const selector = `[data-open-bot="${CSS.escape(bot.id)}"][data-bot-host="${CSS.escape(bot.host)}"] [data-chats-bot]`
  return elPanelScroll.querySelector(selector)
}

function positionChatsPopover() {
  if (!elChatsDrawer || !state.expandedChatsBot || elChatsDrawer.classList.contains('hidden')) return
  const anchor = findChatsAnchorButton(state.expandedChatsBot)
  const vw = window.innerWidth || 420
  const vh = window.innerHeight || 700
  const popWidth = Math.min(360, vw - 24)
  elChatsDrawer.style.width = `${popWidth}px`

  if (!anchor) {
    elChatsDrawer.style.left = `${Math.max(12, Math.round((vw - popWidth) / 2))}px`
    elChatsDrawer.style.top = '96px'
    return
  }

  const rect = anchor.getBoundingClientRect()
  const popHeight = Math.min(elChatsDrawer.offsetHeight || 220, Math.round(vh * 0.6))
  const left = Math.min(Math.max(12, Math.round(rect.left)), Math.max(12, vw - popWidth - 12))
  const spaceBelow = vh - rect.bottom - 12
  const spaceAbove = rect.top - 12
  let top
  if (spaceBelow >= popHeight || spaceBelow >= spaceAbove) {
    top = Math.min(Math.round(rect.bottom + 6), Math.max(12, vh - popHeight - 12))
  } else {
    top = Math.max(12, Math.round(rect.top - popHeight - 6))
  }
  elChatsDrawer.style.left = `${left}px`
  elChatsDrawer.style.top = `${top}px`
}

function closeChatsPopover() {
  if (!state.expandedChatsBot) return
  chatsRequestSeq += 1
  chatsAnchorEl = null
  state.expandedChatsBot = null
  state.expandedChats = []
  state.expandedChatsError = ''
  state.expandedChatsLoading = false
  renderChatsDrawer()
  renderMainContent()
}

// 局部更新：会话浮层
function renderChatsDrawer() {
  if (!elChatsDrawer) return
  if (state.expandedChatsBot) {
    elChatsDrawer.classList.remove('hidden')
    elChatsDrawer.innerHTML = renderChatsDrawerHtml(state)
    positionChatsPopover()
  } else {
    elChatsDrawer.classList.add('hidden')
    elChatsDrawer.innerHTML = ''
  }
}

function updateManagerFooterMeta() {
  if (!elManagerFooterMeta) return
  const allBots = getAllBotsFromSnapshot(state.snapshot)
  const assignedSet = new Set()
  for (const g of state.draftGroups) {
    for (const bot of allBots) {
      const mKey = getBotMemberKey(bot)
      if ((g.botIds || []).includes(mKey) || (g.botIds || []).includes(bot.id)) {
        assignedSet.add(mKey)
      }
    }
  }
  const summary = `共 ${state.draftGroups.length} 个自定义分组 · 已分配 ${assignedSet.size}/${allBots.length} 位成员`
  elManagerFooterMeta.textContent = state.managerDirty ? `${summary} · 有未保存修改` : summary
  elManagerFooterMeta.classList.toggle('dirty', state.managerDirty)
}

// 局部更新：独立群组管理弹窗（仅主动打开或编辑弹窗内动作时调用，后台推送不打断输入）
function renderManagerModal() {
  if (!elManagerBackdrop) return
  elManagerBackdrop.classList.toggle('hidden', !state.managerOpen)
  elManagerDirtyBar?.classList.toggle('hidden', !state.managerConfirmClose)
  if (state.managerOpen && elManagerList) {
    elManagerList.innerHTML = renderManagerHtml(
      state.draftGroups,
      getAllBotsFromSnapshot(state.snapshot),
      state.snapshot,
      state.avatarCache,
      state.activeDraftGroupId,
      state.managerConfirmDeleteId,
      state.managerMemberFilter
    )
    updateManagerFooterMeta()
  }
}

function render(options = {}) {
  const { skipManager = false, skipChats = false } = options
  renderHeaderControls()
  renderMainContent()
  if (!skipChats) renderChatsDrawer()
  if (!skipManager) renderManagerModal()
  scheduleMissingAvatarLoads(state.snapshot)
}

function syncSnapshotIntoState(snapshot) {
  mergeAvatarAssets(snapshot)
  state.snapshot = snapshot
  state.loading = false
  if (!state.managerOpen) {
    state.draftGroups = (snapshot.customGroups || []).map((g) => ({ ...g, botIds: [...g.botIds] }))
    state.managerDirty = false
  }
  if (state.expandedChatsBot) {
    const refreshed = findPanelBot(snapshot, state.expandedChatsBot.id, state.expandedChatsBot.host)
    if (refreshed) state.expandedChatsBot = refreshed
  }
}

async function fetchSnapshot(force = false) {
  if (typeof orca === 'undefined' || !orca?.plugin) return
  elRefreshBtn?.classList.add('spinning')
  try {
    const snapshot = await orca.plugin.request('bots.snapshot', { force: Boolean(force) })
    syncSnapshotIntoState(snapshot)
    render({ skipManager: state.managerOpen })
  } catch {
    state.loading = false
    render({ skipManager: state.managerOpen })
    if (state.snapshot) showToast('读取 Bot 列表失败，请稍后刷新。', true)
  } finally {
    elRefreshBtn?.classList.remove('spinning')
  }
}

async function openBot(bot, chatId) {
  const error = botOpenError(bot, chatId)
  if (error) {
    showToast(error, true)
    return
  }
  if (typeof orca === 'undefined' || !orca?.plugin) return
  const lockKey = `${getBotMemberKey(bot)}::${chatId || 'home'}`
  if (openingTargets.has(lockKey)) return
  openingTargets.add(lockKey)
  try {
    const payload = buildOpenChatPayload(bot, chatId)
    const res = await orca.plugin.request('bots.openChat', payload)
    if (!res?.ok) {
      showToast(res?.message || `无法打开「${bot.name}」的会话`, true)
      return
    }
    state.selectedBotId = bot.id
    state.selectedBotHost = bot.host
    state.selectedGroupId = null
    if (chatId && state.expandedChatsBot) {
      closeChatsPopover()
    } else {
      renderMainContent()
    }
    if (res.message) showToast(res.message)
  } catch (err) {
    showToast(`打开会话失败：${err?.message || String(err)}`, true)
  } finally {
    openingTargets.delete(lockKey)
  }
}

async function openGroup(group) {
  if (!group || typeof orca === 'undefined' || !orca?.plugin) return
  const lockKey = `group::${group.id}`
  if (openingTargets.has(lockKey)) return
  openingTargets.add(lockKey)
  try {
    const payload = buildOpenGroupChatPayload(group)
    const res = await orca.plugin.request('bots.openGroupChat', payload)
    if (res?.ok) {
      state.selectedGroupId = group.id
      state.selectedBotId = null
      state.selectedBotHost = null
      renderMainContent()
    } else {
      showToast(res?.message || `无法打开「${group.name}」群聊`, true)
    }
  } catch (err) {
    showToast(`打开群聊失败：${err?.message || String(err)}`, true)
  } finally {
    openingTargets.delete(lockKey)
  }
}

async function toggleBotChats(bot, anchorEl = null) {
  if (!bot || typeof orca === 'undefined' || !orca?.plugin) return
  if (state.expandedChatsBot?.id === bot.id && state.expandedChatsBot.host === bot.host) {
    closeChatsPopover()
    return
  }

  const reqSeq = ++chatsRequestSeq
  chatsAnchorEl = anchorEl
  state.expandedChatsBot = bot
  state.expandedChats = []
  state.expandedChatsError = ''
  state.expandedChatsLoading = true
  renderMainContent()
  renderChatsDrawer()

  try {
    const payload = buildListChatsPayload(bot)
    const res = await orca.plugin.request('bots.listChats', payload)
    if (reqSeq !== chatsRequestSeq) return
    state.expandedChatsLoading = false
    if (res?.ok) {
      state.expandedChats = res.chats || []
      // 用实际拉取到的可打开单聊数校准按钮显示，确保卡片数字与浮层条数完全一致
      if (bot.chatsCount !== state.expandedChats.length) {
        bot.chatsCount = state.expandedChats.length
        renderMainContent()
      }
    } else {
      state.expandedChatsError = res?.message || '拉取会话失败'
    }
  } catch {
    if (reqSeq !== chatsRequestSeq) return
    state.expandedChatsLoading = false
    state.expandedChatsError = '读取会话列表失败，请稍后刷新。'
  }
  renderChatsDrawer()
  scheduleMissingAvatarLoads(state.snapshot)
}

function openManager() {
  if (state.managerOpen) {
    requestCloseManager()
    return
  }
  state.managerOpen = true
  state.managerDirty = false
  state.managerConfirmClose = false
  state.managerConfirmDeleteId = null
  state.managerMemberFilter = 'all'
  state.draftGroups = (state.snapshot?.customGroups || []).map((g) => ({
    ...g,
    botIds: [...g.botIds]
  }))
  state.activeDraftGroupId = state.draftGroups[0]?.id || null
  // 打开弹窗时不自动聚焦任何输入框或按钮
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur()
  }
  elManagerBtn?.classList.add('active')
  renderManagerModal()
  scheduleMissingAvatarLoads(state.snapshot)
}

function forceCloseManager() {
  state.managerOpen = false
  state.managerDirty = false
  state.managerConfirmClose = false
  state.managerConfirmDeleteId = null
  elManagerBtn?.classList.remove('active')
  renderManagerModal()
}

function requestCloseManager() {
  if (!state.managerOpen) return
  if (state.managerDirty) {
    state.managerConfirmClose = true
    elManagerDirtyBar?.classList.remove('hidden')
    return
  }
  forceCloseManager()
}

async function saveDraftGroups() {
  if (typeof orca === 'undefined' || !orca?.plugin) return
  try {
    const cleaned = state.draftGroups
      .map((g) => ({
        id: g.id,
        name: (g.name || '').trim(),
        icon: (g.icon || '👥').trim() || '👥',
        botIds: [...g.botIds]
      }))
      .filter((g) => g.name.length > 0)

    const res = await orca.plugin.request('bots.saveCustomGroups', { groups: cleaned })
    if (res?.snapshot) {
      syncSnapshotIntoState(res.snapshot)
    }
    forceCloseManager()
    render({ skipManager: true })
    showToast('群组已保存')
  } catch (err) {
    showToast(`保存群组失败：${err?.message || String(err)}`, true)
  }
}

// 绑定静态控件事件
elGridBtn?.addEventListener('click', () => {
  state.view = 'grid'
  persistView('grid')
  renderHeaderControls()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elListBtn?.addEventListener('click', () => {
  state.view = 'list'
  persistView('list')
  renderHeaderControls()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elRefreshBtn?.addEventListener('click', () => {
  void fetchSnapshot(true)
})

elManagerBtn?.addEventListener('click', openManager)
elCloseManagerBtn?.addEventListener('click', requestCloseManager)
elCancelManagerBtn?.addEventListener('click', requestCloseManager)
elDiscardManagerBtn?.addEventListener('click', forceCloseManager)
elCancelCloseManagerBtn?.addEventListener('click', () => {
  state.managerConfirmClose = false
  elManagerDirtyBar?.classList.add('hidden')
})

elManagerBackdrop?.addEventListener('click', (e) => {
  if (e.target === elManagerBackdrop) {
    requestCloseManager()
  }
})

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.managerOpen) {
      requestCloseManager()
    } else if (state.expandedChatsBot) {
      closeChatsPopover()
    }
  }
})

document.addEventListener('click', (e) => {
  if (!state.expandedChatsBot) return
  if (elChatsDrawer?.contains(e.target)) return
  if (e.target.closest?.('[data-chats-bot]')) return
  closeChatsPopover()
})

elPanelScroll?.addEventListener('scroll', () => {
  if (state.expandedChatsBot) {
    positionChatsPopover()
  }
}, { passive: true })

window.addEventListener('resize', () => {
  if (state.expandedChatsBot) {
    positionChatsPopover()
  }
})

function addDraftGroupFromInput() {
  const input = elManagerList?.querySelector('[data-mgr-new-name]')
  const name = (input?.value || '').trim()
  if (!name) {
    showToast('请输入新分组名称', true)
    return
  }
  const newId = `group-${Date.now().toString(36)}`
  state.draftGroups.push({
    id: newId,
    name,
    icon: '👥',
    botIds: []
  })
  state.activeDraftGroupId = newId
  state.managerDirty = true
  state.managerConfirmClose = false
  state.managerConfirmDeleteId = null
  state.managerMemberFilter = 'all'
  renderManagerModal()
  scheduleMissingAvatarLoads(state.snapshot)
}

elSaveGroupsBtn?.addEventListener('click', () => {
  void saveDraftGroups()
})

elSearchInput?.addEventListener('input', (e) => {
  state.search = e.target.value || ''
  state.page = 1
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elHostSelect?.addEventListener('change', (e) => {
  state.hostFilter = e.target.value || 'all'
  state.page = 1
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elGroupSelect?.addEventListener('change', (e) => {
  state.groupFilter = e.target.value || 'all'
  state.page = 1
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elStatusPills?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-status]')
  if (!btn) return
  state.statusFilter = btn.getAttribute('data-status') || 'all'
  state.page = 1
  renderHeaderControls()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elPanelScroll?.addEventListener('click', (e) => {
  if (e.target.closest('[data-drag-group]')) {
    e.stopPropagation()
    return
  }

  const pageBtn = e.target.closest('[data-page-nav]')
  if (pageBtn) {
    if (pageBtn.disabled) return
    const nextPage = Number.parseInt(pageBtn.getAttribute('data-page-nav') || '1', 10)
    if (Number.isFinite(nextPage) && nextPage >= 1) {
      state.page = nextPage
      renderMainContent()
      scheduleMissingAvatarLoads(state.snapshot)
    }
    return
  }

  const chatsBtn = e.target.closest('[data-chats-bot]')
  if (chatsBtn) {
    e.stopPropagation()
    const bot = botFromCard(chatsBtn.closest('[data-open-bot]'))
    if (bot) void toggleBotChats(bot, chatsBtn)
    else showToast(botOpenError(bot), true)
    return
  }

  const toggleEl = e.target.closest('[data-toggle-group]')
  if (toggleEl) {
    e.stopPropagation()
    const gid = toggleEl.getAttribute('data-toggle-group')
    if (gid) {
      state.collapsed[gid] = !state.collapsed[gid]
      persistCollapsed()
      renderMainContent()
    }
    return
  }

  const groupOpenEl = e.target.closest('[data-open-group]')
  if (groupOpenEl) {
    const group = findGroupById(groupOpenEl.getAttribute('data-open-group'))
    if (group) void openGroup(group)
    return
  }

  const botEl = e.target.closest('[data-open-bot]')
  if (botEl) {
    void openBot(botFromCard(botEl))
  }
})

function clearGroupDragIndicators() {
  if (!elPanelScroll) return
  for (const el of elPanelScroll.querySelectorAll('.group-block.dragging, .group-block.drag-over-top, .group-block.drag-over-bottom')) {
    el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom')
  }
}

elPanelScroll?.addEventListener('dragstart', (e) => {
  const handle = e.target.closest?.('[data-drag-group]')
  if (!handle) return
  const gid = handle.getAttribute('data-drag-group')
  if (!gid) return
  draggingGroupId = gid
  const block = handle.closest('.group-block')
  if (block) block.classList.add('dragging')
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData('text/plain', gid)
    } catch {
      // 忽略部分环境下的 dataTransfer 限制
    }
    const header = handle.closest('.group-header, .group-header-a')
    if (header && typeof e.dataTransfer.setDragImage === 'function') {
      e.dataTransfer.setDragImage(header, 24, 18)
    }
  }
})

elPanelScroll?.addEventListener('dragover', (e) => {
  if (!draggingGroupId) return
  const targetBlock = e.target.closest?.('.group-block')
  if (!targetBlock) return
  const targetId = targetBlock.getAttribute('data-group')
  if (!targetId || targetId === draggingGroupId) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'

  const rect = targetBlock.getBoundingClientRect()
  const isAfter = e.clientY > rect.top + rect.height / 2
  for (const el of elPanelScroll.querySelectorAll('.group-block.drag-over-top, .group-block.drag-over-bottom')) {
    if (el !== targetBlock) el.classList.remove('drag-over-top', 'drag-over-bottom')
  }
  targetBlock.classList.toggle('drag-over-top', !isAfter)
  targetBlock.classList.toggle('drag-over-bottom', isAfter)
})

elPanelScroll?.addEventListener('drop', (e) => {
  if (!draggingGroupId) return
  const targetBlock = e.target.closest?.('.group-block')
  const sourceId = draggingGroupId
  draggingGroupId = null
  clearGroupDragIndicators()
  if (!targetBlock) return
  const targetId = targetBlock.getAttribute('data-group')
  if (!targetId || targetId === sourceId) return
  e.preventDefault()

  const rect = targetBlock.getBoundingClientRect()
  const position = e.clientY > rect.top + rect.height / 2 ? 'after' : 'before'
  const visibleIds = getVisibleSections(state.snapshot, state).map((s) => s.id)
  state.groupOrder = reorderGroupIds(state.groupOrder, visibleIds, sourceId, targetId, position)
  persistGroupOrder()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elPanelScroll?.addEventListener('dragend', () => {
  draggingGroupId = null
  clearGroupDragIndicators()
})

elPanelScroll?.addEventListener('change', (e) => {
  const sizeSelect = e.target.closest('[data-page-size]')
  if (!sizeSelect) return
  const nextSize = Number.parseInt(sizeSelect.value, 10)
  if (PAGE_SIZE_OPTIONS.includes(nextSize)) {
    state.pageSize = nextSize
    state.page = 1
    persistPageSize(nextSize)
    renderMainContent()
    scheduleMissingAvatarLoads(state.snapshot)
  }
})

elChatsDrawer?.addEventListener('click', (e) => {
  if (e.target.closest('[data-close-chats]')) {
    closeChatsPopover()
    return
  }
  const item = e.target.closest('[data-open-chat-id]')
  if (item && state.expandedChatsBot) {
    const chatId = item.getAttribute('data-open-chat-id')
    if (!chatId?.trim()) return showToast('缺少目标会话 ID，请刷新会话列表。', true)
    void openBot(state.expandedChatsBot, chatId)
  }
})

elManagerList?.addEventListener('click', (e) => {
  if (e.target.closest('[data-mgr-add]')) {
    addDraftGroupFromInput()
    return
  }

  const filterBtn = e.target.closest('[data-mgr-filter]')
  if (filterBtn) {
    state.managerMemberFilter = filterBtn.getAttribute('data-mgr-filter') || 'all'
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
    return
  }

  const selectNav = e.target.closest('[data-mgr-select]')
  if (selectNav) {
    state.activeDraftGroupId = selectNav.getAttribute('data-mgr-select')
    state.managerConfirmDeleteId = null
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
    return
  }

  const delBtn = e.target.closest('[data-mgr-delete]')
  if (delBtn) {
    state.managerConfirmDeleteId = delBtn.getAttribute('data-mgr-delete')
    renderManagerModal()
    return
  }

  const cancelDelBtn = e.target.closest('[data-mgr-delete-cancel]')
  if (cancelDelBtn) {
    state.managerConfirmDeleteId = null
    renderManagerModal()
    return
  }

  const confirmDelBtn = e.target.closest('[data-mgr-delete-confirm]')
  if (confirmDelBtn) {
    const gid = confirmDelBtn.getAttribute('data-mgr-delete-confirm')
    state.draftGroups = state.draftGroups.filter((g) => g.id !== gid)
    state.managerConfirmDeleteId = null
    state.managerDirty = true
    state.activeDraftGroupId = state.draftGroups[0]?.id || null
    renderManagerModal()
    return
  }

  const chip = e.target.closest('[data-mgr-toggle-bot]')
  if (chip) {
    const raw = chip.getAttribute('data-mgr-toggle-bot') || ''
    const sep = raw.indexOf('::')
    if (sep <= 0) return
    const gid = raw.slice(0, sep)
    const memberKey = raw.slice(sep + 2)
    if (!gid || !memberKey) return
    // 同时清理旧格式仅存 botId 的记录，避免重复
    const rawBotId = memberKey.includes('::') ? memberKey.slice(memberKey.indexOf('::') + 2) : memberKey
    for (const g of state.draftGroups) {
      if (g.id === gid) {
        const hasMember = g.botIds.includes(memberKey) || g.botIds.includes(rawBotId)
        if (hasMember) {
          g.botIds = g.botIds.filter((id) => id !== memberKey && id !== rawBotId)
        } else {
          g.botIds = [...g.botIds.filter((id) => id !== memberKey && id !== rawBotId), memberKey]
        }
      } else {
        // 自定义分组内部保持单归属
        g.botIds = g.botIds.filter((id) => id !== memberKey && id !== rawBotId)
      }
    }
    state.managerDirty = true
    state.managerConfirmClose = false
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
  }
})

elManagerList?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest?.('[data-mgr-new-name]')) {
    e.preventDefault()
    addDraftGroupFromInput()
  }
})

elManagerList?.addEventListener('input', (e) => {
  const iconInput = e.target.closest('[data-mgr-icon]')
  if (iconInput) {
    const gid = iconInput.getAttribute('data-mgr-icon')
    const g = state.draftGroups.find((x) => x.id === gid)
    if (g) {
      g.icon = iconInput.value
      state.managerDirty = true
      const navIcon = elManagerList.querySelector(`[data-mgr-select="${CSS.escape(gid)}"] .manager-nav-icon`)
      if (navIcon) navIcon.textContent = g.icon || '👥'
      updateManagerFooterMeta()
    }
    return
  }
  const nameInput = e.target.closest('[data-mgr-name]')
  if (nameInput) {
    const gid = nameInput.getAttribute('data-mgr-name')
    const g = state.draftGroups.find((x) => x.id === gid)
    if (g) {
      g.name = nameInput.value
      state.managerDirty = true
      const navItem = elManagerList.querySelector(`[data-mgr-select="${CSS.escape(gid)}"] .manager-nav-name`)
      if (navItem) {
        navItem.textContent = g.name || '未命名分组'
      }
      updateManagerFooterMeta()
    }
  }
})

function reportPanelVisibility(visible) {
  if (typeof orca === 'undefined' || !orca?.plugin) return
  void orca.plugin.request('bots.panelVisibility', { visible: Boolean(visible) }).catch(() => {})
}

async function init() {
  render()
  if (typeof orca === 'undefined') return

  reportPanelVisibility(document.visibilityState === 'visible')
  document.addEventListener('visibilitychange', () => {
    reportPanelVisibility(document.visibilityState === 'visible')
  })
  window.addEventListener('pagehide', () => {
    reportPanelVisibility(false)
  })

  if (typeof orca.on === 'function') {
    orca.on('theme', ({ colorScheme }) => {
      document.documentElement.dataset.theme = colorScheme
    })
  }

  try {
    const [savedView, savedCollapsed, savedPageSize, savedGroupOrder, defaultView] = await Promise.all([
      orca.storage.get(STORAGE_VIEW_KEY).catch(() => null),
      orca.storage.get(STORAGE_COLLAPSED_KEY).catch(() => null),
      orca.storage.get(STORAGE_PAGE_SIZE_KEY).catch(() => null),
      orca.storage.get(STORAGE_GROUP_ORDER_KEY).catch(() => null),
      orca.settings.get('defaultView').catch(() => 'grid')
    ])
    if (savedView === 'grid' || savedView === 'list') {
      state.view = savedView
    } else if (defaultView === 'grid' || defaultView === 'list') {
      state.view = defaultView
    }
    if (savedCollapsed && typeof savedCollapsed === 'object' && !Array.isArray(savedCollapsed)) {
      state.collapsed = { ...savedCollapsed }
    }
    if (PAGE_SIZE_OPTIONS.includes(Number(savedPageSize))) {
      state.pageSize = Number(savedPageSize)
    }
    if (Array.isArray(savedGroupOrder)) {
      state.groupOrder = savedGroupOrder.filter((id) => typeof id === 'string' && id.trim().length > 0)
    }
  } catch {
    // 忽略存储读取失败
  }

  if (orca.plugin && typeof orca.plugin.on === 'function') {
    orca.plugin.on('bots.updated', (snapshot) => {
      syncSnapshotIntoState(snapshot)
      // 局部更新：弹窗打开期间保留草稿与焦点；会话浮层打开期间保持浮层不丢失
      render({ skipManager: state.managerOpen, skipChats: true })
    })
  }

  await fetchSnapshot(false)
}

void init()
