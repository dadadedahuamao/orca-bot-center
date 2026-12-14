// Browser frame controller for Bot Command Center HTML panel.
import {
  botOpenError,
  buildGroupInspirationPrompt,
  buildListChatsPayload,
  buildOpenChatPayload,
  buildOpenGroupChatPayload,
  CHATS_PARENT_COLLAPSE_KEY,
  createInitialPanelState,
  findPanelBot,
  getAllBotsFromSnapshot,
  getBotMemberKey,
  getFilteredUniqueBots,
  getVisibleSections,
  isChatChildOpen,
  isChatParentOpen,
  isCustomImageIcon,
  PAGE_SIZE_OPTIONS,
  paginateList,
  renderChatsDrawerHtml,
  renderGroupFilterOptionsHtml,
  renderGroupGlyphInnerHtml,
  renderHostOptionsHtml,
  renderIconPickerPopoverHtml,
  renderManagerHtml,
  renderSectionsHtml,
  renderStatusPillsHtml,
  reorderGroupIds,
  resolveBotAvatarUrl,
  resolveGroupIconId,
  resolveGroupIconValue,
  sanitizeUploadedSvgText
} from './panel-core.js'

const STORAGE_VIEW_KEY = 'ui.viewMode'
const STORAGE_COLLAPSED_KEY = 'ui.collapsedGroups'
const STORAGE_PAGE_SIZE_KEY = 'ui.pageSize'
const STORAGE_GROUP_ORDER_KEY = 'ui.groupOrder'
const STORAGE_FILTERS_KEY = 'ui.filters'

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
const elIconPopover = document.getElementById('iconPopover')
const elIconUploadInput = document.getElementById('iconUploadInput')
const elManagerPillToast = document.getElementById('managerPillToast')
const elManagerPillToastText = document.getElementById('managerPillToastText')
const elToast = document.getElementById('toast')

let toastTimer = null
let managerPillTimer = null
let chatsRequestSeq = 0
let chatsAnchorEl = null
let draggingGroupId = null
let iconPopoverGroupId = null
let savedDraftBaseline = []
const openingTargets = new Set()

const MAX_UPLOAD_RAW_BYTES = 8 * 1024 * 1024
const MAX_CUSTOM_ICON_BYTES = 32 * 1024
const MAX_CUSTOM_ICON_DATA_URL_CHARS = 48 * 1024
const ICON_GEN_RPC_TIMEOUT_MS = 60_000

// 三合一分组图标选择浮层状态（预设图标 / AI 生成 / 本地上传）
const iconPicker = {
  tab: 'preset', // preset | ai | upload
  aiStyle: 'vector', // vector | cartoon | 3d | pixel
  aiPrompt: '',
  aiStatus: 'idle', // idle | loading | ready
  aiDataUrl: '',
  aiEngineLabel: '',
  aiError: '',
  aiSeed: 0,
  aiReqSeq: 0,
  aiAbortController: null,
  apiConfigLoaded: false,
  apiConfigOpen: false,
  apiSaving: false,
  apiConfig: {
    mode: 'vector',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-1',
    hasApiKey: false,
    maskedApiKey: ''
  },
  apiBaseDraft: 'https://api.openai.com/v1',
  apiModelDraft: 'gpt-image-1',
  apiKeyDraft: '',
  uploadDataUrl: '',
  uploadError: ''
}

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
  }, 2600)
}

function showManagerPillToast(message, isError = false) {
  if (!elManagerPillToast || !elManagerPillToastText) {
    showToast(message, isError)
    return
  }
  elManagerPillToastText.textContent = message
  elManagerPillToast.classList.toggle('is-warn', Boolean(isError))
  elManagerPillToast.classList.remove('hidden')
  if (managerPillTimer) clearTimeout(managerPillTimer)
  managerPillTimer = setTimeout(() => {
    elManagerPillToast.classList.add('hidden')
  }, 2400)
}

function hideManagerPillToast() {
  if (managerPillTimer) {
    clearTimeout(managerPillTimer)
    managerPillTimer = null
  }
  elManagerPillToast?.classList.add('hidden')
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

function persistFilters() {
  if (typeof orca === 'undefined' || !orca?.storage) return
  void orca.storage.set(STORAGE_FILTERS_KEY, {
    statusFilter: state.statusFilter || 'all',
    hostFilter: state.hostFilter || 'all',
    groupFilter: state.groupFilter || 'all'
  }).catch(() => {})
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

// 局部更新：顶部工具栏、状态胶囊与筛选下拉
function renderHeaderControls() {
  elGridBtn?.classList.toggle('active', state.view === 'grid')
  elGridBtn?.setAttribute('aria-pressed', state.view === 'grid' ? 'true' : 'false')
  elListBtn?.classList.toggle('active', state.view === 'list')
  elListBtn?.setAttribute('aria-pressed', state.view === 'list' ? 'true' : 'false')
  elManagerBtn?.classList.toggle('active', state.managerOpen)

  if (elStatusPills) {
    const unavailable = state.snapshot?.rosterError ||
      (state.snapshot?.counts?.all === 0 && state.snapshot?.unreachableHosts?.length)
    elStatusPills.innerHTML = renderStatusPillsHtml(unavailable ? null : state.snapshot?.counts, state.statusFilter)
  }

  const hasValidSnapshot = Boolean(state.snapshot && !state.snapshot.rosterError)

  if (elHostSelect) {
    if (hasValidSnapshot) {
      const hostIds = new Set((state.snapshot?.hosts || []).map((h) => h.id))
      if (state.hostFilter !== 'all' && !hostIds.has(state.hostFilter)) {
        state.hostFilter = 'all'
      }
    }
    elHostSelect.innerHTML = renderHostOptionsHtml(state.snapshot?.hosts || [], state.hostFilter)
  }

  if (elGroupSelect) {
    if (hasValidSnapshot) {
      const groups = state.snapshot?.groups || []
      const validGroups = new Set(groups.map((g) => g.id))
      if (groups.some((g) => g.source === 'db')) validGroups.add('chats')
      if ((state.snapshot?.soloBots || []).length > 0) validGroups.add('solo-bots')
      if (state.groupFilter !== 'all' && !validGroups.has(state.groupFilter)) {
        state.groupFilter = 'all'
      }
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

// 三合一图标选择浮层控制与三处实时联动
function getDraftGroupMemberCount(group) {
  if (!group) return 0
  const allBots = getAllBotsFromSnapshot(state.snapshot)
  return allBots.filter((bot) => {
    const mKey = getBotMemberKey(bot)
    return (group.botIds || []).includes(mKey) || (group.botIds || []).includes(bot.id)
  }).length
}

function updateIconTriggerOpenVisual() {
  if (!elManagerList) return
  for (const btn of elManagerList.querySelectorAll('[data-mgr-icon-trigger]')) {
    const gid = btn.getAttribute('data-mgr-icon-trigger')
    const isOpen = Boolean(iconPopoverGroupId && gid === iconPopoverGroupId && !elIconPopover?.classList.contains('hidden'))
    btn.classList.toggle('open', isOpen)
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false')
  }
}

function positionIconPopover(anchorEl = null) {
  if (!elIconPopover || !iconPopoverGroupId || elIconPopover.classList.contains('hidden')) return
  const trigger =
    (anchorEl && anchorEl.isConnected ? anchorEl : null) ||
    elManagerList?.querySelector(`[data-mgr-icon-trigger="${CSS.escape(iconPopoverGroupId)}"]`)
  const vw = window.innerWidth || 420
  const vh = window.innerHeight || 680
  const popW = Math.min(368, vw - 16)
  elIconPopover.style.width = `${popW}px`

  if (!trigger) {
    elIconPopover.style.left = `${Math.max(8, Math.round((vw - popW) / 2))}px`
    elIconPopover.style.top = '16px'
    return
  }

  const rect = trigger.getBoundingClientRect()
  const measuredH = elIconPopover.offsetHeight || 360
  const maxPopH = Math.max(200, vh - 20)
  const popH = Math.min(measuredH, maxPopH)
  const left = Math.max(8, Math.min(vw - popW - 8, Math.round(rect.left)))
  const spaceBelow = vh - rect.bottom - 12
  const spaceAbove = rect.top - 12
  let top
  if (spaceBelow >= popH || spaceBelow >= spaceAbove) {
    top = Math.min(Math.round(rect.bottom + 8), Math.max(10, vh - popH - 10))
  } else {
    top = Math.max(10, Math.round(rect.top - popH - 8))
  }
  elIconPopover.style.left = `${left}px`
  elIconPopover.style.top = `${top}px`
}

function renderIconPopoverContent() {
  if (!elIconPopover || !iconPopoverGroupId) return
  const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
  if (!group) {
    closeIconPopover()
    return
  }
  const activeIconId = resolveGroupIconId(group)
  elIconPopover.innerHTML = renderIconPickerPopoverHtml({
    tab: iconPicker.tab,
    groupName: group.name || '未命名分组',
    groupCount: getDraftGroupMemberCount(group),
    activeIconId,
    aiStyle: iconPicker.aiStyle,
    aiPrompt: iconPicker.aiPrompt,
    aiStatus: iconPicker.aiStatus,
    aiDataUrl: iconPicker.aiDataUrl,
    aiEngineLabel: iconPicker.aiEngineLabel,
    aiError: iconPicker.aiError,
    apiConfig: iconPicker.apiConfig,
    apiConfigOpen: iconPicker.apiConfigOpen,
    apiBaseDraft: iconPicker.apiBaseDraft,
    apiModelDraft: iconPicker.apiModelDraft,
    apiKeyDraft: iconPicker.apiKeyDraft,
    apiSaving: iconPicker.apiSaving,
    uploadDataUrl: iconPicker.uploadDataUrl,
    uploadError: iconPicker.uploadError
  })
  positionIconPopover()
}

function abortActiveAiGeneration() {
  if (iconPicker.aiAbortController) {
    try {
      iconPicker.aiAbortController.abort()
    } catch {
      // 忽略中止异常
    }
    iconPicker.aiAbortController = null
  }
}

function closeIconPopover() {
  iconPicker.aiReqSeq += 1
  abortActiveAiGeneration()
  if (iconPicker.aiStatus === 'loading') {
    iconPicker.aiStatus = iconPicker.aiDataUrl ? 'ready' : 'idle'
  }
  iconPopoverGroupId = null
  elIconPopover?.classList.add('hidden')
  updateIconTriggerOpenVisual()
}

async function loadIconApiConfig() {
  if (typeof orca === 'undefined' || !orca?.plugin) return
  try {
    const res = await orca.plugin.request('bots.getIconApiConfig', undefined)
    if (res?.ok && res.config) {
      iconPicker.apiConfig = { ...res.config }
      iconPicker.apiBaseDraft = res.config.baseUrl || 'https://api.openai.com/v1'
      iconPicker.apiModelDraft = res.config.model || 'gpt-image-1'
      iconPicker.apiKeyDraft = ''
      iconPicker.apiConfigLoaded = true
      if (iconPopoverGroupId && iconPicker.tab === 'ai') {
        renderIconPopoverContent()
      }
    }
  } catch {
    // 静默回退免配置本机矢量模式
  }
}

function openIconPopover(anchorEl, groupId) {
  if (!elIconPopover || !anchorEl) return
  const group = state.draftGroups.find((g) => g.id === groupId)
  if (!group) return
  const switchedGroup = iconPopoverGroupId !== groupId
  iconPopoverGroupId = groupId
  if (switchedGroup || !iconPicker.aiPrompt.trim()) {
    iconPicker.aiPrompt = buildGroupInspirationPrompt(group.name)
    iconPicker.aiStatus = 'idle'
    iconPicker.aiDataUrl = ''
    iconPicker.aiEngineLabel = ''
    iconPicker.aiError = ''
    iconPicker.uploadDataUrl = ''
    iconPicker.uploadError = ''
    iconPicker.apiConfigOpen = false
  }
  elIconPopover.classList.remove('hidden')
  renderIconPopoverContent()
  positionIconPopover(anchorEl)
  updateIconTriggerOpenVisual()
  // 严格遵循不自动聚焦浮层内任何控件
  if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur()
  }
  if (!iconPicker.apiConfigLoaded) {
    void loadIconApiConfig()
  }
}

/**
 * 实时同步三处图标预览：
 * 1. 主面板一级折叠行（26px 图标槽）
 * 2. 弹窗左侧分组列表（24px 图标槽）
 * 3. 弹窗右侧图标选择按钮（24px 图标槽）
 */
function syncGroupIconLivePreview(group) {
  if (!group) return
  const innerHtml = renderGroupGlyphInnerHtml(group)
  const isArt = isCustomImageIcon(group.icon)
  const escapedId = CSS.escape(group.id)

  // 1. 弹窗左侧分组列表
  const navIcon = elManagerList?.querySelector(`[data-mgr-select="${escapedId}"] .manager-nav-icon`)
  if (navIcon) {
    navIcon.classList.toggle('is-art', isArt)
    navIcon.innerHTML = innerHtml
  }

  // 2. 弹窗右侧图标触发按钮
  const triggerBtn = elManagerList?.querySelector(`[data-mgr-icon-trigger="${escapedId}"]`)
  if (triggerBtn) {
    triggerBtn.setAttribute('data-current-icon', resolveGroupIconId(group))
    const glyph = triggerBtn.querySelector('.icon-picker-glyph')
    if (glyph) {
      glyph.classList.toggle('is-art', isArt)
      glyph.innerHTML = innerHtml
    }
  }

  // 3. 主面板一级折叠行即时联动预览
  const mainGlyph = elPanelScroll?.querySelector(`.group-block[data-group="${escapedId}"] .group-glyph`)
  if (mainGlyph) {
    mainGlyph.classList.toggle('is-art', isArt)
    mainGlyph.innerHTML = innerHtml
  }
}

function applyIconToActivePopoverGroup(iconValue, toastMessage) {
  if (!iconPopoverGroupId || !iconValue) return
  const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
  if (!group) return
  group.icon = iconValue
  recomputeManagerDirty()
  state.managerConfirmClose = false
  syncGroupIconLivePreview(group)
  updateManagerFooterMeta()
  if (iconPicker.tab === 'preset') {
    renderIconPopoverContent()
  }
  if (toastMessage) {
    showManagerPillToast(toastMessage)
  }
}

/**
 * 前端 Canvas 自动居中裁剪缩放位图至 128×128，确保压缩后 ≤ 32KB。
 */
async function compressBitmapDataUrlTo128(sourceUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      try {
        const size = 128
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('当前环境无法创建图像裁剪画布'))
          return
        }
        const sw = img.naturalWidth || img.width || size
        const sh = img.naturalHeight || img.height || size
        const crop = Math.min(sw, sh)
        const sx = Math.max(0, Math.round((sw - crop) / 2))
        const sy = Math.max(0, Math.round((sh - crop) / 2))
        ctx.clearRect(0, 0, size, size)
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, sx, sy, crop, crop, 0, 0, size, size)

        const candidates = []
        for (const q of [0.86, 0.72, 0.56, 0.42]) {
          const webp = canvas.toDataURL('image/webp', q)
          if (webp.startsWith('data:image/webp;base64,')) {
            candidates.push(webp)
          }
        }
        const png = canvas.toDataURL('image/png')
        if (png.startsWith('data:image/png;base64,')) {
          candidates.push(png)
        }
        const jpeg = canvas.toDataURL('image/jpeg', 0.82)
        if (jpeg.startsWith('data:image/jpeg;base64,')) {
          candidates.push(jpeg)
        }

        const withinBudget = candidates.find((u) => u.length <= MAX_CUSTOM_ICON_DATA_URL_CHARS)
        if (withinBudget) {
          resolve(withinBudget)
          return
        }
        // 极端高熵图片二次缩至 96×96 兜底保证 ≤ 32KB
        const fallbackCanvas = document.createElement('canvas')
        fallbackCanvas.width = 96
        fallbackCanvas.height = 96
        const fctx = fallbackCanvas.getContext('2d')
        if (fctx) {
          fctx.drawImage(canvas, 0, 0, 96, 96)
          const smallWebp = fallbackCanvas.toDataURL('image/webp', 0.65)
          if (smallWebp.startsWith('data:image/webp;base64,') && smallWebp.length <= MAX_CUSTOM_ICON_DATA_URL_CHARS) {
            resolve(smallWebp)
            return
          }
          const smallJpeg = fallbackCanvas.toDataURL('image/jpeg', 0.72)
          if (smallJpeg.length <= MAX_CUSTOM_ICON_DATA_URL_CHARS) {
            resolve(smallJpeg)
            return
          }
        }
        reject(new Error('图片压缩后仍超过 32KB 上限，请换用更简洁的图片'))
      } catch (err) {
        reject(err instanceof Error ? err : new Error('图片裁剪压缩失败'))
      }
    }
    img.onerror = () => reject(new Error('无法解析所选图片，请确认文件格式未损坏'))
    img.src = sourceUrl
  })
}

async function handleUploadedIconFile(file) {
  if (!file) return
  const mime = (file.type || '').toLowerCase()
  const nameLower = (file.name || '').toLowerCase()
  const isSvg = mime === 'image/svg+xml' || nameLower.endsWith('.svg')
  const isBitmap = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(mime) ||
    /\.(png|jpe?g|webp)$/i.test(nameLower)

  if (!isSvg && !isBitmap) {
    iconPicker.uploadError = '仅支持 PNG / JPG / WebP / SVG 格式图片'
    renderIconPopoverContent()
    return
  }
  if (file.size > MAX_UPLOAD_RAW_BYTES) {
    iconPicker.uploadError = '所选文件过大，请选择 8MB 以内的图片'
    renderIconPopoverContent()
    return
  }

  iconPicker.uploadError = ''
  try {
    if (isSvg) {
      const svgText = await file.text()
      const safeSvgUrl = sanitizeUploadedSvgText(svgText)
      if (!safeSvgUrl) {
        iconPicker.uploadError = 'SVG 内容为空、体积超 32KB 或不包含可渲染图形，请更换文件'
        renderIconPopoverContent()
        return
      }
      iconPicker.uploadDataUrl = safeSvgUrl
      renderIconPopoverContent()
      return
    }

    const rawDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取本地图片失败'))
      reader.readAsDataURL(file)
    })
    const compressed = await compressBitmapDataUrlTo128(rawDataUrl)
    iconPicker.uploadDataUrl = compressed
    renderIconPopoverContent()
  } catch (err) {
    iconPicker.uploadError = err?.message || '处理上传图片失败，请更换文件重试'
    renderIconPopoverContent()
  }
}

async function triggerAiIconGeneration(incrementSeed = false) {
  if (!iconPopoverGroupId || typeof orca === 'undefined' || !orca?.plugin) return
  const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
  if (!group) return
  if (incrementSeed) iconPicker.aiSeed += 1
  abortActiveAiGeneration()
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  iconPicker.aiAbortController = controller
  const reqSeq = ++iconPicker.aiReqSeq
  iconPicker.aiStatus = 'loading'
  iconPicker.aiError = ''
  renderIconPopoverContent()

  try {
    const res = await orca.plugin.request(
      'bots.generateGroupIcon',
      {
        prompt: (iconPicker.aiPrompt || '').trim() || buildGroupInspirationPrompt(group.name),
        groupName: group.name || '',
        style: iconPicker.aiStyle,
        seed: iconPicker.aiSeed
      },
      controller
        ? { timeoutMs: ICON_GEN_RPC_TIMEOUT_MS, signal: controller.signal }
        : { timeoutMs: ICON_GEN_RPC_TIMEOUT_MS }
    )
    if (reqSeq !== iconPicker.aiReqSeq) return
    iconPicker.aiAbortController = null
    if (!res?.ok || !res.dataUrl) {
      iconPicker.aiStatus = 'idle'
      iconPicker.aiError = res?.message || 'AI 图标生成失败，请稍后重试'
      renderIconPopoverContent()
      return
    }
    let finalDataUrl = res.dataUrl
    // API 彩图模式返回的大图自动经 Canvas 居中裁剪缩放至 128×128 ≤ 32KB
    if (!finalDataUrl.startsWith('data:image/svg+xml;base64,')) {
      finalDataUrl = await compressBitmapDataUrlTo128(finalDataUrl)
      if (reqSeq !== iconPicker.aiReqSeq) return
    }
    if (!isCustomImageIcon(finalDataUrl)) {
      iconPicker.aiStatus = 'idle'
      iconPicker.aiError = '生成的图标未通过安全校验或体积超限，请重新生成'
      renderIconPopoverContent()
      return
    }
    iconPicker.aiDataUrl = finalDataUrl
    iconPicker.aiEngineLabel = res.engineLabel || (res.mode === 'api' ? '由生图 API 实时生成' : '由本机 AI 实时创作')
    iconPicker.aiStatus = 'ready'
    iconPicker.aiError = ''
    renderIconPopoverContent()
  } catch (err) {
    if (reqSeq !== iconPicker.aiReqSeq) return
    iconPicker.aiAbortController = null
    iconPicker.aiStatus = 'idle'
    iconPicker.aiError = `AI 图标生成失败：${err?.message || '请稍后重试'}`
    renderIconPopoverContent()
  }
}

async function saveIconApiSettings(mode) {
  if (typeof orca === 'undefined' || !orca?.plugin || iconPicker.apiSaving) return
  iconPicker.apiSaving = true
  renderIconPopoverContent()
  try {
    const payload =
      mode === 'vector'
        ? { mode: 'vector' }
        : {
            mode: 'api',
            baseUrl: (iconPicker.apiBaseDraft || '').trim(),
            apiKey: (iconPicker.apiKeyDraft || '').trim(),
            model: (iconPicker.apiModelDraft || '').trim()
          }
    const res = await orca.plugin.request('bots.saveIconApiConfig', payload)
    if (res?.config) {
      iconPicker.apiConfig = { ...res.config }
      iconPicker.apiBaseDraft = res.config.baseUrl || 'https://api.openai.com/v1'
      iconPicker.apiModelDraft = res.config.model || 'gpt-image-1'
      iconPicker.apiKeyDraft = ''
      iconPicker.apiConfigLoaded = true
    }
    if (res?.ok) {
      iconPicker.apiConfigOpen = false
      showManagerPillToast(res.message || (res.config?.mode === 'api' ? '已启用 API 彩图模式' : '已切回本机 AI 矢量模式'))
    } else {
      showManagerPillToast(res?.message || '保存 API 配置失败', true)
    }
  } catch (err) {
    showManagerPillToast(`保存 API 配置失败：${err?.message || String(err)}`, true)
  } finally {
    iconPicker.apiSaving = false
    renderIconPopoverContent()
  }
}

function cloneDraftGroups(list) {
  return (list || []).map((g) => ({
    ...g,
    botIds: [...(g.botIds || [])]
  }))
}

function recomputeManagerDirty() {
  state.managerDirty = JSON.stringify(savedDraftBaseline) !== JSON.stringify(state.draftGroups)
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
  if (state.managerDirty) {
    elManagerFooterMeta.innerHTML = `
      <span class="dirty-dot" aria-hidden="true"></span>
      <span class="footer-meta-dirty-text">有未保存更改 · 已分配 ${assignedSet.size}/${allBots.length} 位成员</span>
      <button type="button" class="inline-link-btn" data-mgr-restore="1">还原</button>
    `
  } else {
    elManagerFooterMeta.innerHTML = `<span>共 ${state.draftGroups.length} 个自定义分组 · 已分配 ${assignedSet.size}/${allBots.length} 位成员</span>`
  }
}

function setCreateInlineError(message) {
  state.managerCreateError = message || ''
  const input = elManagerList?.querySelector('[data-mgr-new-name]')
  const errBox = elManagerList?.querySelector('[data-mgr-create-error]')
  if (errBox) {
    const textSpan = errBox.querySelector('span')
    if (textSpan && message) textSpan.textContent = message
    errBox.classList.toggle('hidden', !message)
  }
  if (input) {
    if (message) {
      input.classList.remove('is-error')
      void input.offsetWidth
      input.classList.add('is-error')
    } else {
      input.classList.remove('is-error')
    }
  }
}

// 局部更新：独立群组管理弹窗（仅主动打开或编辑弹窗内动作时调用，后台推送不打断输入）
function renderManagerModal() {
  if (!elManagerBackdrop) return
  elManagerBackdrop.classList.toggle('hidden', !state.managerOpen)
  elManagerDirtyBar?.classList.toggle('hidden', !state.managerConfirmClose)
  if (!state.managerOpen) {
    closeIconPopover()
    hideManagerPillToast()
    return
  }
  if (elManagerList) {
    elManagerList.innerHTML = renderManagerHtml(
      state.draftGroups,
      getAllBotsFromSnapshot(state.snapshot),
      state.snapshot,
      state.avatarCache,
      state.activeDraftGroupId,
      state.managerConfirmDeleteId,
      state.managerMemberFilter,
      {
        createError: state.managerCreateError,
        createInputValue: state.managerCreateName,
        readonlyExpanded: state.managerReadonlyExpanded,
        iconPopoverGroupId
      }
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
    const normalized = (snapshot.customGroups || []).map((g) => ({
      ...g,
      icon: resolveGroupIconValue(g),
      botIds: [...(g.botIds || [])]
    }))
    state.draftGroups = cloneDraftGroups(normalized)
    savedDraftBaseline = cloneDraftGroups(normalized)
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
  // 切换会话前确保当前折叠展开与筛选态已落盘，避免跨工作区刷新回退
  persistCollapsed()
  persistFilters()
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
  persistCollapsed()
  persistFilters()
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
  state.managerCreateError = ''
  state.managerCreateName = ''
  state.managerReadonlyExpanded = false
  const initialGroups = (state.snapshot?.customGroups || []).map((g) => ({
    ...g,
    icon: resolveGroupIconValue(g),
    botIds: [...(g.botIds || [])]
  }))
  state.draftGroups = cloneDraftGroups(initialGroups)
  savedDraftBaseline = cloneDraftGroups(initialGroups)
  state.activeDraftGroupId = state.draftGroups[0]?.id || null
  // 打开弹窗时绝不自动聚焦任何输入框或按钮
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
  state.managerCreateError = ''
  state.managerCreateName = ''
  closeIconPopover()
  hideManagerPillToast()
  elManagerBtn?.classList.remove('active')
  renderManagerModal()
  // 放弃修改关闭时恢复主面板真实已保存的分组图标
  renderMainContent()
}

function requestCloseManager() {
  if (!state.managerOpen) return
  closeIconPopover()
  if (state.managerDirty) {
    state.managerConfirmClose = true
    elManagerDirtyBar?.classList.remove('hidden')
    return
  }
  forceCloseManager()
}

async function saveDraftGroups() {
  if (typeof orca === 'undefined' || !orca?.plugin) return
  const emptyGroup = state.draftGroups.find((g) => !(g.name || '').trim())
  if (emptyGroup) {
    state.activeDraftGroupId = emptyGroup.id
    renderManagerModal()
    showManagerPillToast('请先填写分组名称再保存', true)
    return
  }

  try {
    const cleaned = state.draftGroups
      .map((g) => ({
        id: g.id,
        name: (g.name || '').trim(),
        icon: resolveGroupIconValue(g),
        botIds: [...(g.botIds || [])]
      }))
      .filter((g) => g.name.length > 0)

    const res = await orca.plugin.request('bots.saveCustomGroups', { groups: cleaned })
    if (res?.snapshot) {
      syncSnapshotIntoState(res.snapshot)
    }
    forceCloseManager()
    render({ skipManager: true })
    showToast('群组配置已保存')
  } catch (err) {
    showManagerPillToast(`保存群组失败：${err?.message || String(err)}`, true)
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

elManagerFooterMeta?.addEventListener('click', (e) => {
  if (e.target.closest('[data-mgr-restore]')) {
    state.draftGroups = cloneDraftGroups(savedDraftBaseline)
    state.managerDirty = false
    state.managerConfirmClose = false
    state.managerConfirmDeleteId = null
    state.managerCreateError = ''
    if (!state.draftGroups.some((g) => g.id === state.activeDraftGroupId)) {
      state.activeDraftGroupId = state.draftGroups[0]?.id || null
    }
    closeIconPopover()
    renderManagerModal()
    renderMainContent()
    scheduleMissingAvatarLoads(state.snapshot)
    showManagerPillToast('已还原到上次保存状态')
  }
})

elIconPopover?.addEventListener('click', (e) => {
  e.stopPropagation()

  if (e.target.closest('[data-pop-close]')) {
    closeIconPopover()
    return
  }

  const tabBtn = e.target.closest('[data-pop-tab]')
  if (tabBtn) {
    const nextTab = tabBtn.getAttribute('data-pop-tab')
    if (nextTab === 'preset' || nextTab === 'ai' || nextTab === 'upload') {
      if (iconPicker.aiStatus === 'loading') {
        iconPicker.aiReqSeq += 1
        abortActiveAiGeneration()
        iconPicker.aiStatus = iconPicker.aiDataUrl ? 'ready' : 'idle'
      }
      iconPicker.tab = nextTab
      renderIconPopoverContent()
      if (nextTab === 'ai' && !iconPicker.apiConfigLoaded) {
        void loadIconApiConfig()
      }
    }
    return
  }

  const opt = e.target.closest('[data-pick-icon]')
  if (opt && iconPopoverGroupId) {
    const picked = opt.getAttribute('data-pick-icon')
    const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
    if (group && picked) {
      applyIconToActivePopoverGroup(picked, `已为「${group.name || '未命名分组'}」切换预设图标`)
    }
    return
  }

  const styleBtn = e.target.closest('[data-pop-ai-style]')
  if (styleBtn) {
    const nextStyle = styleBtn.getAttribute('data-pop-ai-style')
    if (nextStyle) {
      iconPicker.aiStyle = nextStyle
      renderIconPopoverContent()
    }
    return
  }

  if (e.target.closest('[data-pop-inspire]')) {
    const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
    iconPicker.aiPrompt = buildGroupInspirationPrompt(group?.name || '')
    iconPicker.aiError = ''
    renderIconPopoverContent()
    return
  }

  if (e.target.closest('[data-pop-ai-start]')) {
    void triggerAiIconGeneration(false)
    return
  }

  if (e.target.closest('[data-pop-ai-regen]')) {
    void triggerAiIconGeneration(true)
    return
  }

  if (e.target.closest('[data-pop-ai-cancel]')) {
    iconPicker.aiReqSeq += 1
    abortActiveAiGeneration()
    iconPicker.aiStatus = iconPicker.aiDataUrl ? 'ready' : 'idle'
    renderIconPopoverContent()
    return
  }

  if (e.target.closest('[data-pop-ai-apply]') && isCustomImageIcon(iconPicker.aiDataUrl)) {
    const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
    applyIconToActivePopoverGroup(
      iconPicker.aiDataUrl,
      `已将 AI 图标应用到「${group?.name || '未命名分组'}」，主面板已同步预览`
    )
    closeIconPopover()
    return
  }

  if (e.target.closest('[data-pop-toggle-api]')) {
    iconPicker.apiConfigOpen = !iconPicker.apiConfigOpen
    renderIconPopoverContent()
    return
  }

  if (e.target.closest('[data-pop-use-vector]')) {
    void saveIconApiSettings('vector')
    return
  }

  if (e.target.closest('[data-pop-save-api]')) {
    void saveIconApiSettings('api')
    return
  }

  if (e.target.closest('[data-pop-upload-dropzone]') || e.target.closest('[data-pop-upload-replace]')) {
    elIconUploadInput?.click()
    return
  }

  if (e.target.closest('[data-pop-upload-apply]') && isCustomImageIcon(iconPicker.uploadDataUrl)) {
    const group = state.draftGroups.find((g) => g.id === iconPopoverGroupId)
    applyIconToActivePopoverGroup(
      iconPicker.uploadDataUrl,
      `已将本地图标应用到「${group?.name || '未命名分组'}」，主面板已同步预览`
    )
    closeIconPopover()
  }
})

elIconPopover?.addEventListener('input', (e) => {
  if (e.target.closest?.('[data-pop-ai-prompt]')) {
    iconPicker.aiPrompt = e.target.value || ''
    return
  }
  if (e.target.closest?.('[data-pop-api-base]')) {
    iconPicker.apiBaseDraft = e.target.value || ''
    return
  }
  if (e.target.closest?.('[data-pop-api-key]')) {
    iconPicker.apiKeyDraft = e.target.value || ''
    return
  }
  if (e.target.closest?.('[data-pop-api-model]')) {
    iconPicker.apiModelDraft = e.target.value || ''
  }
})

elIconPopover?.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-pop-upload-dropzone]')) {
    e.preventDefault()
    elIconUploadInput?.click()
  }
})

elIconPopover?.addEventListener('dragover', (e) => {
  const dz = e.target.closest?.('[data-pop-upload-dropzone]')
  if (!dz) return
  e.preventDefault()
  dz.classList.add('dragover')
})

elIconPopover?.addEventListener('dragleave', (e) => {
  const dz = e.target.closest?.('[data-pop-upload-dropzone]')
  if (dz) dz.classList.remove('dragover')
})

elIconPopover?.addEventListener('drop', (e) => {
  const dz = e.target.closest?.('[data-pop-upload-dropzone]')
  if (!dz) return
  e.preventDefault()
  dz.classList.remove('dragover')
  const file = e.dataTransfer?.files?.[0]
  if (file) void handleUploadedIconFile(file)
})

elIconUploadInput?.addEventListener('change', (e) => {
  const file = e.target.files?.[0]
  if (file) void handleUploadedIconFile(file)
  e.target.value = ''
})

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (elIconPopover && !elIconPopover.classList.contains('hidden')) {
      closeIconPopover()
      return
    }
    if (state.managerOpen) {
      requestCloseManager()
    } else if (state.expandedChatsBot) {
      closeChatsPopover()
    }
  }
})

document.addEventListener('click', (e) => {
  if (elIconPopover && !elIconPopover.classList.contains('hidden')) {
    if (!elIconPopover.contains(e.target) && !e.target.closest?.('[data-mgr-icon-trigger]')) {
      closeIconPopover()
    }
  }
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
  if (elIconPopover && !elIconPopover.classList.contains('hidden')) {
    positionIconPopover()
  }
})

function addDraftGroupFromInput() {
  const input = elManagerList?.querySelector('[data-mgr-new-name]')
  const name = (input?.value || '').trim()
  if (!name) {
    setCreateInlineError('请输入新分组名称')
    return
  }
  const duplicated = state.draftGroups.some((g) => (g.name || '').trim() === name)
  if (duplicated) {
    setCreateInlineError(`已存在名为「${name}」的分组`)
    return
  }
  setCreateInlineError('')
  state.managerCreateName = ''
  const newId = `group-${Date.now().toString(36)}`
  state.draftGroups.push({
    id: newId,
    name,
    icon: 'layers',
    botIds: []
  })
  state.activeDraftGroupId = newId
  recomputeManagerDirty()
  state.managerConfirmClose = false
  state.managerConfirmDeleteId = null
  state.managerMemberFilter = 'all'
  closeIconPopover()
  renderManagerModal()
  scheduleMissingAvatarLoads(state.snapshot)
  showManagerPillToast(`已新建分组「${name}」`)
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
  persistFilters()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elGroupSelect?.addEventListener('change', (e) => {
  state.groupFilter = e.target.value || 'all'
  state.page = 1
  persistFilters()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

elStatusPills?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-status]')
  if (!btn) return
  state.statusFilter = btn.getAttribute('data-status') || 'all'
  state.page = 1
  persistFilters()
  renderHeaderControls()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
})

function toggleChatParent() {
  const wasOpen = isChatParentOpen(state.collapsed)
  state.collapsed[CHATS_PARENT_COLLAPSE_KEY] = wasOpen
  persistCollapsed()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
}

function toggleChatChild(gid) {
  if (!gid) return
  const wasOpen = isChatChildOpen(state.collapsed, gid)
  state.collapsed[gid] = wasOpen ? true : false
  persistCollapsed()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
}

function toggleCustomGroup(gid) {
  if (!gid) return
  state.collapsed[gid] = !state.collapsed[gid]
  persistCollapsed()
  renderMainContent()
  scheduleMissingAvatarLoads(state.snapshot)
}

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

  // 群聊「进群聊 ↗」按钮位于子行右侧，优先拦截点击避免误触折叠/展开
  const groupOpenEl = e.target.closest('[data-open-group]')
  if (groupOpenEl) {
    e.stopPropagation()
    const group = findGroupById(groupOpenEl.getAttribute('data-open-group'))
    if (group) void openGroup(group)
    return
  }

  // 一级「群聊」父节点折叠/展开
  const chatParentToggle = e.target.closest('[data-toggle-chat-parent]')
  if (chatParentToggle) {
    e.stopPropagation()
    toggleChatParent()
    return
  }

  // 二级具体群聊子行折叠/展开成员卡片
  const chatChildToggle = e.target.closest('[data-toggle-chat-child]')
  if (chatChildToggle) {
    e.stopPropagation()
    toggleChatChild(chatChildToggle.getAttribute('data-toggle-chat-child'))
    return
  }

  // 自定义分组 / 独立 Bot 折叠/展开
  const toggleEl = e.target.closest('[data-toggle-group]')
  if (toggleEl) {
    e.stopPropagation()
    toggleCustomGroup(toggleEl.getAttribute('data-toggle-group'))
    return
  }

  const botEl = e.target.closest('[data-open-bot]')
  if (botEl) {
    void openBot(botFromCard(botEl))
  }
})

// 支持键盘 Enter / Space 切换分组折叠展开或进入群聊
elPanelScroll?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return
  if (e.target.closest?.('button, input, select, textarea, a')) return
  const groupOpenEl = e.target.closest?.('[data-open-group]')
  if (groupOpenEl) {
    e.preventDefault()
    const group = findGroupById(groupOpenEl.getAttribute('data-open-group'))
    if (group) void openGroup(group)
    return
  }
  if (e.target.closest?.('[data-toggle-chat-parent]')) {
    e.preventDefault()
    toggleChatParent()
    return
  }
  const chatChildToggle = e.target.closest?.('[data-toggle-chat-child]')
  if (chatChildToggle) {
    e.preventDefault()
    toggleChatChild(chatChildToggle.getAttribute('data-toggle-chat-child'))
    return
  }
  const toggleEl = e.target.closest?.('[data-toggle-group]')
  if (toggleEl) {
    e.preventDefault()
    toggleCustomGroup(toggleEl.getAttribute('data-toggle-group'))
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
    const header = handle.closest('.group-row-head, .s1-row-head, .s1-native-wrap')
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
  const visibleIds = Array.from(elPanelScroll.querySelectorAll('.group-block[data-group]'))
    .map((el) => el.getAttribute('data-group'))
    .filter(Boolean)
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

  if (e.target.closest('[data-mgr-toggle-readonly]')) {
    state.managerReadonlyExpanded = !state.managerReadonlyExpanded
    renderManagerModal()
    return
  }

  const iconTrigger = e.target.closest('[data-mgr-icon-trigger]')
  if (iconTrigger) {
    e.stopPropagation()
    const gid = iconTrigger.getAttribute('data-mgr-icon-trigger')
    if (elIconPopover && !elIconPopover.classList.contains('hidden') && iconPopoverGroupId === gid) {
      closeIconPopover()
    } else {
      openIconPopover(iconTrigger, gid)
    }
    return
  }

  const filterBtn = e.target.closest('[data-mgr-filter]')
  if (filterBtn) {
    state.managerMemberFilter = filterBtn.getAttribute('data-mgr-filter') || 'all'
    closeIconPopover()
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
    return
  }

  const selectNav = e.target.closest('[data-mgr-select]')
  if (selectNav) {
    state.activeDraftGroupId = selectNav.getAttribute('data-mgr-select')
    state.managerConfirmDeleteId = null
    closeIconPopover()
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
    return
  }

  const delBtn = e.target.closest('[data-mgr-delete]')
  if (delBtn) {
    state.managerConfirmDeleteId = delBtn.getAttribute('data-mgr-delete')
    closeIconPopover()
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
    const target = state.draftGroups.find((g) => g.id === gid)
    state.draftGroups = state.draftGroups.filter((g) => g.id !== gid)
    state.managerConfirmDeleteId = null
    recomputeManagerDirty()
    state.activeDraftGroupId = state.draftGroups[0]?.id || null
    closeIconPopover()
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)
    if (target) showManagerPillToast(`已删除分组「${target.name}」`)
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

    const activeGroup = state.draftGroups.find((g) => g.id === gid)
    const allBots = getAllBotsFromSnapshot(state.snapshot)
    const bot = allBots.find((b) => getBotMemberKey(b) === memberKey)
    const rawBotId = memberKey.includes('::') ? memberKey.slice(memberKey.indexOf('::') + 2) : memberKey

    const prevOwner = state.draftGroups.find(
      (g) => (g.botIds || []).includes(memberKey) || (g.botIds || []).includes(rawBotId)
    )
    const wasInCurrent = Boolean(
      activeGroup && ((activeGroup.botIds || []).includes(memberKey) || (activeGroup.botIds || []).includes(rawBotId))
    )

    for (const g of state.draftGroups) {
      g.botIds = (g.botIds || []).filter((id) => id !== memberKey && id !== rawBotId)
    }

    if (activeGroup && !wasInCurrent) {
      activeGroup.botIds.push(memberKey)
    }

    recomputeManagerDirty()
    state.managerConfirmClose = false
    renderManagerModal()
    scheduleMissingAvatarLoads(state.snapshot)

    if (activeGroup && bot) {
      if (wasInCurrent) {
        showManagerPillToast(`已将「${bot.name}」移出「${activeGroup.name}」`)
      } else if (prevOwner && prevOwner.id !== activeGroup.id) {
        showManagerPillToast(`已将「${bot.name}」从「${prevOwner.name}」移入「${activeGroup.name}」`)
      } else {
        showManagerPillToast(`已将「${bot.name}」加入「${activeGroup.name}」`)
      }
    }
  }
})

elManagerList?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest?.('[data-mgr-new-name]')) {
    e.preventDefault()
    addDraftGroupFromInput()
  }
})

elManagerList?.addEventListener('input', (e) => {
  const newNameInput = e.target.closest('[data-mgr-new-name]')
  if (newNameInput) {
    state.managerCreateName = newNameInput.value || ''
    if (state.managerCreateError) {
      setCreateInlineError('')
    }
    return
  }

  const nameInput = e.target.closest('[data-mgr-name]')
  if (nameInput) {
    const gid = nameInput.getAttribute('data-mgr-name')
    const g = state.draftGroups.find((x) => x.id === gid)
    if (g) {
      g.name = nameInput.value
      recomputeManagerDirty()
      const navItem = elManagerList.querySelector(`[data-mgr-select="${CSS.escape(gid)}"] .manager-nav-name`)
      if (navItem) {
        navItem.textContent = g.name.trim() || '未命名分组'
      }
      const navIcon = elManagerList.querySelector(`[data-mgr-select="${CSS.escape(gid)}"] .manager-nav-icon`)
      if (navIcon) {
        navIcon.classList.toggle('is-art', isCustomImageIcon(g.icon))
        navIcon.innerHTML = renderGroupGlyphInnerHtml(g)
      }
      if (iconPopoverGroupId === gid && elIconPopover && !elIconPopover.classList.contains('hidden')) {
        const inspireBtn = elIconPopover.querySelector('[data-pop-inspire]')
        if (inspireBtn) inspireBtn.textContent = `填入「${g.name.trim() || '未命名分组'}」灵感`
        const miniTitle = elIconPopover.querySelector('.mini-row-title')
        if (miniTitle) miniTitle.textContent = g.name.trim() || '未命名分组'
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
    const [savedView, savedCollapsed, savedPageSize, savedGroupOrder, savedFilters, defaultView] = await Promise.all([
      orca.storage.get(STORAGE_VIEW_KEY).catch(() => null),
      orca.storage.get(STORAGE_COLLAPSED_KEY).catch(() => null),
      orca.storage.get(STORAGE_PAGE_SIZE_KEY).catch(() => null),
      orca.storage.get(STORAGE_GROUP_ORDER_KEY).catch(() => null),
      orca.storage.get(STORAGE_FILTERS_KEY).catch(() => null),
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
    if (savedFilters && typeof savedFilters === 'object' && !Array.isArray(savedFilters)) {
      if (['all', 'waiting', 'working', 'idle', 'paused'].includes(savedFilters.statusFilter)) {
        state.statusFilter = savedFilters.statusFilter
      }
      if (typeof savedFilters.hostFilter === 'string' && savedFilters.hostFilter.trim()) {
        state.hostFilter = savedFilters.hostFilter
      }
      if (typeof savedFilters.groupFilter === 'string' && savedFilters.groupFilter.trim()) {
        state.groupFilter = savedFilters.groupFilter
      }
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
  // 打开面板时不自动聚焦任何输入框或按钮
  if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur()
  }
}

void init()
