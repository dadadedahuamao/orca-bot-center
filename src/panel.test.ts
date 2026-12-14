// Automated tests for panel filtering, rendering, and interactive state logic.
import { assert, test } from 'orca/testing'
import {
  AI_ICON_STYLES,
  botOpenError,
  buildGroupInspirationPrompt,
  buildListChatsPayload,
  buildOpenChatPayload,
  buildOpenGroupChatPayload,
  CHATS_PARENT_COLLAPSE_KEY,
  createInitialPanelState,
  findPanelBot,
  getFilteredUniqueBots,
  getVisibleSections,
  GROUP_ICONS,
  isChatChildOpen,
  isChatParentOpen,
  isCustomImageIcon,
  paginateList,
  renderAvatarInnerHtml,
  renderChatsDrawerHtml,
  renderGroupFilterOptionsHtml,
  renderGroupGlyphInnerHtml,
  renderHostOptionsHtml,
  renderIconPickerPopoverHtml,
  renderIconPopoverHtml,
  renderManagerHtml,
  renderSectionsHtml,
  renderStatusPillsHtml,
  renderTableViewHtml,
  reorderGroupIds,
  resolveGroupIconId,
  resolveGroupIconValue,
  S1_ICONS,
  sanitizeUploadedSvgText
} from './panel-core.js'

const SAMPLE_SNAPSHOT = {
  groups: [
    {
      id: 'db:group-demo',
      groupId: 'group-demo',
      name: '示例项目团队',
      icon: '🎬',
      source: 'db',
      host: 'local',
      folder: 'group-demo',
      folderWorkspaceId: 'demo-group-workspace',
      canOpenGroupChat: true,
      latestAuthor: '示例项目团队开发者',
      latestPreview: '示例任务已完成',
      botIds: ['b1', 'b2'],
      counts: { all: 2, waiting: 1, working: 1, idle: 0, paused: 0 },
      bots: [
        {
          id: 'b1',
          name: '示例项目团队设计师',
          shortName: '示例项目团队…',
          agent: 'antigravity',
          avatar: 'mascot:H2',
          avatarKey: 'mascot:H2',
          avatarColor: '#b3dbf4',
          emoji: '🎨',
          accentColor: 'rgba(91,140,255,0.2)',
          specialty: '设计示例页面',
          paused: false,
          host: 'local',
          hostLabel: '本机',
          isRemote: false,
          chatsCount: 2,
          hasHomeChat: true,
          status: 'working',
          unread: false,
          lastActivityAt: 100,
          groupId: 'db:group-demo'
        },
        {
          id: 'b2',
          name: '示例项目团队开发者',
          shortName: '示例项目团队…',
          agent: 'claude',
          avatar: null,
          avatarKey: null,
          avatarColor: null,
          emoji: '⚡',
          accentColor: 'rgba(245,158,11,0.2)',
          specialty: '开发示例组件',
          paused: false,
          host: '192.0.2.42',
          hostLabel: '192.0.2.42',
          isRemote: true,
          folderWorkspaceId: 'paired-home',
          hostUnreachable: false,
          chatsCount: 1,
          hasHomeChat: true,
          status: 'waiting',
          unread: true,
          lastActivityAt: 200,
          groupId: 'db:group-demo'
        }
      ]
    }
  ],
  soloBots: [
    {
      id: 'b3',
      name: '示例音频助手',
      shortName: '示例音频助手',
      agent: 'claude',
      avatar: 'mascot:P3',
      avatarKey: 'mascot:P3',
      avatarColor: '#b3dbf4',
      emoji: '🔇',
      accentColor: 'rgba(34,197,94,0.18)',
      specialty: '整理音频样本',
      paused: false,
      host: 'local',
      hostLabel: '本机',
      isRemote: false,
      chatsCount: 8,
      hasHomeChat: true,
      status: 'idle',
      unread: false,
      lastActivityAt: 50,
      groupId: null
    }
  ],
  customGroups: [{ id: 'group-custom', name: '常用群组', icon: '📌', botIds: ['b3'] }],
  avatarAssets: {
    'mascot:H2': 'data:image/webp;base64,UklGRh4AAABXRUJQ',
    'mascot:P3': 'data:image/webp;base64,UklGRh4AAABXRUJQ'
  },
  hosts: [
    { id: 'local', label: '本机', count: 2, isRemote: false },
    { id: '192.0.2.42', label: '192.0.2.42', count: 1, isRemote: true }
  ],
  counts: { all: 3, waiting: 1, working: 1, idle: 1, paused: 0 },
  updatedAt: 1000,
  warnings: []
}

test('distinguishes missing CLI, read error, empty list, offline nodes and active filters without showing raw warnings', () => {
  const state = { ...createInitialPanelState(), loading: false }
  const empty = { counts: { all: 0 }, warnings: ['/private/example/hidden'] }
  assert.ok(renderSectionsHtml([], { ...state, snapshot: empty }).includes('暂无 Bot'))
  for (const message of ['未找到可用的 Orca CLI，请刷新。', '读取 Bot 列表失败，请刷新。']) {
    const html = renderSectionsHtml([], { ...state, snapshot: { ...empty, rosterError: { message } } })
    assert.ok(html.includes(message))
    assert.equal(html.includes('hidden'), false)
    assert.equal(html.includes('没有匹配'), false)
  }
  const offline = { ...empty, unreachableHosts: ['test-node'] }
  assert.ok(renderSectionsHtml([], { ...state, snapshot: offline }).includes('离线或不可达'))
  const filtered = { ...state, snapshot: SAMPLE_SNAPSHOT, search: 'no results' }
  assert.ok(renderSectionsHtml(getVisibleSections(SAMPLE_SNAPSHOT, filtered), filtered).includes('没有匹配的 Bot'))
  assert.ok(renderStatusPillsHtml(null, 'all').includes('全部 —'))
  assert.ok(renderStatusPillsHtml(empty.counts, 'all').includes('全部 0'))
})

test('filters by status, host, and search across bot name, group name, and specialty', () => {
  const state = { ...createInitialPanelState('grid'), loading: false, snapshot: SAMPLE_SNAPSHOT }

  // Default shows 2 sections (group + solo)
  assert.equal(getVisibleSections(SAMPLE_SNAPSHOT, state).length, 2)

  // Filter by status = waiting
  state.statusFilter = 'waiting'
  const waitingSections = getVisibleSections(SAMPLE_SNAPSHOT, state)
  assert.equal(waitingSections.length, 1)
  assert.equal(waitingSections[0].bots.length, 1)
  assert.equal(waitingSections[0].bots[0].id, 'b2')

  // Filter by host = local
  state.statusFilter = 'all'
  state.hostFilter = 'local'
  const localSections = getVisibleSections(SAMPLE_SNAPSHOT, state)
  assert.equal(localSections.length, 2)
  assert.equal(localSections[0].bots.length, 1)
  assert.equal(localSections[1].bots.length, 1)

  // Search by specialty keyword
  state.hostFilter = 'all'
  state.search = '音频样本'
  const searchSections = getVisibleSections(SAMPLE_SNAPSHOT, state)
  assert.equal(searchSections.length, 1)
  assert.equal(searchSections[0].id, 'solo-bots')
  assert.equal(searchSections[0].bots[0].id, 'b3')
})

test('renders flat top-level groups alongside equal-weight 群聊 collapsible row, linear SVG icons (zero emoji), list view, real avatars, chats drawer, and redesigned group manager', () => {
  const state = {
    ...createInitialPanelState('grid'),
    loading: false,
    snapshot: SAMPLE_SNAPSHOT,
    selectedGroupId: 'db:group-demo'
  }
  // 具体群聊展开（false）以同时检验成员卡渲染
  state.collapsed = { 'db:group-demo': false }

  const sections = getVisibleSections(SAMPLE_SNAPSHOT, state)
  const gridHtml = renderSectionsHtml(sections, state)
  // 无最外层静态分区小标题；「群聊」与「独立 Bot」直接按同规格一级折叠行平级排在最外层
  assert.ok(gridHtml.includes('s1-wrap'))
  assert.equal(gridHtml.includes('section-kicker'), false)
  assert.equal(gridHtml.includes('chats-kicker'), false)
  assert.equal(gridHtml.includes('s1-section-block'), false)
  assert.equal(gridHtml.includes('自定义分组'), false)
  assert.equal(gridHtml.includes('<span>独立 Bot</span><span>1 位</span>'), false)
  assert.ok(gridHtml.includes('group-row-head s1-row-head chats-parent-head'))
  assert.ok(gridHtml.includes(`<span class="group-glyph s1-glyph chat-parent-glyph">${S1_ICONS.chatGroup}</span>`))
  // 「群聊」默认图标为满幅渐变圆角层叠双聊天气泡矢量徽章（对齐自定义 AI 渐变徽章风格）
  assert.ok(S1_ICONS.chatGroup.includes('class="chat-badge-svg"'))
  assert.ok(S1_ICONS.chatGroup.includes('viewBox="0 0 64 64"'))
  assert.ok(S1_ICONS.chatGroup.includes('id="bccChatBadgeBg"'))
  assert.ok(S1_ICONS.chatGroup.includes('id="bccChatBadgeGlow"'))
  assert.ok(S1_ICONS.chatGroup.includes('id="bccChatBubbleFront"'))
  assert.ok(S1_ICONS.chatGroup.includes('id="bccChatBubbleBack"'))
  assert.ok(gridHtml.includes('<span class="group-name s1-group-name">群聊</span>'))
  assert.ok(gridHtml.includes('<span class="group-count s1-count">1</span>'))
  assert.ok(gridHtml.includes('<span class="group-name s1-group-name">独立 Bot</span>'))
  assert.equal(gridHtml.includes('chat-children-wrap'), false)
  assert.equal((gridHtml.match(/>群聊</g) || []).length, 1)
  assert.equal(gridHtml.includes('Orca 群聊'), false)
  assert.ok(gridHtml.includes(`data-group="${CHATS_PARENT_COLLAPSE_KEY}"`))
  assert.ok(gridHtml.includes('data-toggle-chat-parent="1" role="button" tabindex="0" aria-expanded="true"'))
  assert.ok(gridHtml.includes('class="chat-children-list"'))
  assert.ok(gridHtml.includes('chat-child-head s1-native-wrap selected'))
  assert.ok(gridHtml.includes('data-toggle-chat-child="db:group-demo" role="button" tabindex="0" aria-expanded="true"'))
  assert.ok(gridHtml.includes(`class="drag-handle" draggable="true" data-drag-group="${CHATS_PARENT_COLLAPSE_KEY}"`))
  assert.ok(gridHtml.includes('chevron-icon'))
  assert.ok(gridHtml.includes(S1_ICONS.chevron))
  assert.ok(gridHtml.includes('data-open-group="db:group-demo" data-target-type="group"'))
  assert.ok(gridHtml.includes('<span>进群聊</span>'))
  assert.ok(gridHtml.includes(S1_ICONS.arrowUpRight))
  assert.ok(gridHtml.includes('avatar-stack'))
  assert.ok(gridHtml.includes('示例项目团队开发者：示例任务已完成'))
  assert.equal(gridHtml.includes('左侧栏打开'), false)
  assert.equal(gridHtml.includes('👥'), false)
  assert.equal(gridHtml.includes('🤖'), false)
  assert.equal(gridHtml.includes('🎬'), false)
  assert.ok(gridHtml.includes('data-open-bot="b1" data-target-type="bot"'))
  assert.ok(gridHtml.includes('pulse-dot waiting'))
  assert.ok(gridHtml.includes('1 等你'))
  assert.ok(gridHtml.includes('1 运行中'))
  assert.ok(gridHtml.includes('全部空闲'))
  assert.ok(gridHtml.includes('bot-grid s1-members'))
  assert.ok(gridHtml.includes('<div class="card-name bot-name s1-member-name"><span>示例项目团队设计师</span></div>'))
  assert.ok(gridHtml.includes('<div class="card-name bot-name s1-member-name"><span>示例项目团队开发者</span></div>'))
  assert.equal(gridHtml.includes('示例项目团队…'), false)
  assert.ok(gridHtml.includes('title="示例项目团队设计师：设计示例页面"'))
  assert.ok(gridHtml.includes('class="avatar-img"'))
  assert.ok(gridHtml.includes('data:image/webp;base64,UklGRh4AAABXRUJQ'))
  assert.ok(gridHtml.includes('data-chats-bot="b3"'))
  assert.ok(gridHtml.includes('>.42</span>'))

  // 12 款分组线性 SVG 图标库与语义映射（彻底 0 廉价 Emoji）
  assert.equal(GROUP_ICONS.length, 12)
  assert.deepEqual(
    GROUP_ICONS.map((i) => i.id),
    ['globe', 'code', 'layers', 'users', 'sparkles', 'target', 'terminal', 'folder', 'bolt', 'shield', 'palette', 'database']
  )
  assert.equal(renderGroupGlyphInnerHtml({ name: '公共', icon: '👥', source: 'custom' }), S1_ICONS.globe)
  assert.equal(renderGroupGlyphInnerHtml({ name: '开发相关', icon: '👥', source: 'custom' }), S1_ICONS.code)
  assert.equal(renderGroupGlyphInnerHtml({ name: '其他分组', icon: '', source: 'custom' }), S1_ICONS.layers)
  assert.equal(renderGroupGlyphInnerHtml({ name: '独立 Bot', icon: '🤖', kind: 'solo' }), S1_ICONS.bot)
  assert.equal(resolveGroupIconId({ name: '安全审计', icon: 'shield', source: 'custom' }), 'shield')
  assert.equal(renderGroupGlyphInnerHtml({ name: '常用群组', icon: '📌', source: 'custom' }).includes('📌'), false)
  assert.ok(renderGroupGlyphInnerHtml({ name: '常用群组', icon: '📌', source: 'custom' }).includes('<svg'))

  const popoverHtml = renderIconPopoverHtml('palette')
  assert.equal((popoverHtml.match(/data-pick-icon="/g) || []).length, 12)
  assert.ok(popoverHtml.includes('class="icon-opt active"\n        data-pick-icon="palette"'))

  // Switch to compact list view — top-level 群聊 collapsible row stays consistent
  state.view = 'list'
  state.collapsed = {}
  const listHtml = renderSectionsHtml(sections, state)
  assert.ok(listHtml.includes('chat-child-head s1-native-wrap selected'))
  assert.ok(listHtml.includes('group-row-head s1-row-head chats-parent-head'))
  assert.ok(listHtml.includes(`<span class="group-glyph s1-glyph chat-parent-glyph">${S1_ICONS.chatGroup}</span>`))
  assert.ok(listHtml.includes('<span class="group-name s1-group-name">群聊</span>'))
  assert.ok(listHtml.includes('<span class="group-count s1-count">1</span>'))
  assert.equal(listHtml.includes('section-kicker'), false)
  assert.equal(listHtml.includes('chats-kicker'), false)
  assert.equal(listHtml.includes('chat-children-wrap'), false)
  assert.equal((listHtml.match(/>群聊</g) || []).length, 1)
  assert.equal(listHtml.includes('Orca 群聊'), false)
  assert.ok(listHtml.includes('data-open-group="db:group-demo"'))
  assert.ok(listHtml.includes('bot-list'))
  assert.ok(listHtml.includes('示例项目团队设计师'))
  assert.ok(listHtml.includes('整理音频样本'))

  // Unsynced DB group without folderWorkspaceId renders sidebar hint instead of 进群聊
  const unsyncedHtml = renderSectionsHtml(
    [{ ...sections[0], canOpenGroupChat: false, folderWorkspaceId: null }],
    state
  )
  assert.ok(unsyncedHtml.includes('左侧栏打开'))
  assert.equal(unsyncedHtml.includes('<span>进群聊</span>'), false)

  // Status pills & host selector
  const pillsHtml = renderStatusPillsHtml(SAMPLE_SNAPSHOT.counts, 'waiting')
  assert.ok(pillsHtml.includes('全部 3'))
  assert.ok(pillsHtml.includes('status-pill pill active" data-status="waiting"'))

  const hostsHtml = renderHostOptionsHtml(SAMPLE_SNAPSHOT.hosts, '192.0.2.42')
  assert.ok(hostsHtml.includes('192.0.2.42 (1)'))

  // Chats drawer filters out group-member proxy sessions and tags normal chats with targetType='chat'
  const expandedChats = [
    { id: 'bot-group-member-leaked-1', title: '示例项目团队', home: false, closed: false, lastActivityAt: 199, lastAsked: null, lastSaid: '内部代理' },
    { id: 'c-home', title: 'Home', home: true, closed: false, lastActivityAt: 99, lastAsked: null, lastSaid: '已完成处理' }
  ]
  const drawerHtml = renderChatsDrawerHtml({ ...state, expandedChatsBot: SAMPLE_SNAPSHOT.soloBots[0], expandedChats })
  assert.ok(drawerHtml.includes('示例音频助手'))
  assert.ok(drawerHtml.includes('data-open-chat-id="c-home" data-target-type="chat"'))
  assert.equal(drawerHtml.includes('bot-group-member-leaked-1'), false)
  assert.ok(drawerHtml.includes('已完成处理'))

  // 新版「群组管理」弹窗：改名 群聊 (1) · 只读同步（默认折叠）、线性图标选择器、行内校验、成员归属、0 廉价 Emoji
  const mgrHtml = renderManagerHtml(
    SAMPLE_SNAPSHOT.customGroups,
    [...SAMPLE_SNAPSHOT.groups[0].bots, ...SAMPLE_SNAPSHOT.soloBots],
    SAMPLE_SNAPSHOT,
    state.avatarCache,
    'group-custom',
    null,
    'all',
    { createError: '请输入新分组名称', readonlyExpanded: false }
  )
  assert.ok(mgrHtml.includes('群聊 (1)'))
  assert.ok(mgrHtml.includes('只读同步'))
  assert.equal(mgrHtml.includes('Orca 已有群组'), false)
  assert.ok(mgrHtml.includes('readonly-chats-footer"'))
  assert.ok(mgrHtml.includes('aria-expanded="false"'))
  assert.ok(mgrHtml.includes('create-input manager-create-input is-error'))
  assert.ok(mgrHtml.includes('请输入新分组名称'))
  assert.ok(mgrHtml.includes('data-mgr-icon-trigger="group-custom"'))
  assert.ok(mgrHtml.includes('filter-segmented'))
  assert.ok(mgrHtml.includes('member-card mgr-member-card member-chip selected assigned'))
  assert.ok(mgrHtml.includes('已在本组'))
  assert.ok(mgrHtml.includes('未分组'))
  assert.equal(mgrHtml.includes('👥'), false)
  assert.equal(mgrHtml.includes('📌'), false)

  // 左下角只读群聊展开态
  const mgrExpanded = renderManagerHtml(
    SAMPLE_SNAPSHOT.customGroups,
    [...SAMPLE_SNAPSHOT.groups[0].bots, ...SAMPLE_SNAPSHOT.soloBots],
    SAMPLE_SNAPSHOT,
    state.avatarCache,
    'group-custom',
    null,
    'all',
    { readonlyExpanded: true }
  )
  assert.ok(mgrExpanded.includes('readonly-chats-footer open'))
  assert.ok(mgrExpanded.includes('aria-expanded="true"'))
})

test('targets the exact node and only forwards the home folder for a paired Bot card', () => {
  const remote = SAMPLE_SNAPSHOT.groups[0].bots[1]
  const local = { ...remote, host: 'local', hostLabel: '本机', isRemote: false }
  const snapshot = { soloBots: [local, remote] }
  assert.equal(findPanelBot(snapshot, remote.id, remote.host), remote)
  assert.equal(findPanelBot(snapshot, remote.id, 'local'), local)
  assert.equal(findPanelBot(snapshot, remote.id, 'unknown'), null)
  assert.equal(findPanelBot({ soloBots: [remote, remote] }, remote.id, remote.host), null)
  assert.deepEqual(buildOpenChatPayload(remote), {
    targetType: 'bot', botId: 'b2', botName: remote.name, host: remote.host, folderWorkspaceId: 'paired-home'
  })
  assert.equal('folderWorkspaceId' in buildOpenChatPayload(local), false)
  assert.equal('folderWorkspaceId' in buildOpenChatPayload(remote, 'history'), false)
  assert.equal('folderWorkspaceId' in buildListChatsPayload(remote), false)
  assert.equal(botOpenError(remote), '')
  assert.equal(botOpenError(local), '')
  assert.ok(botOpenError({ ...remote, host: '' }).includes('缺少远端节点信息'))
  assert.ok(botOpenError(remote, 'chat:bot-group-member-internal').includes('拦截'))
})

test('shows clear offline and missing-workspace hints in both views and for empty offline nodes', () => {
  const remote = SAMPLE_SNAPSHOT.groups[0].bots[1]
  const offline = { ...remote, hostUnreachable: true, hostLabel: 'Node <1>' }
  const missing = { ...remote, id: 'missing', folderWorkspaceId: null }
  assert.ok(botOpenError(offline).includes('离线或不可达'))
  assert.ok(botOpenError(missing).includes('缺少主工作区 ID'))
  assert.equal(botOpenError(missing, 'active-chat'), '')
  assert.equal('folderWorkspaceId' in buildOpenChatPayload(missing), false)
  const host = { id: 'node-2', label: 'Node <2>', isRemote: true, unreachable: true, count: 0 }
  const snapshot = { soloBots: [offline, missing], hosts: [host] }
  for (const view of ['grid', 'list']) {
    const state = { ...createInitialPanelState(view), snapshot, loading: false }
    const html = renderSectionsHtml(getVisibleSections(snapshot, state), state)
    assert.ok(html.includes('data-bot-host="192.0.2.42"'))
    assert.ok(html.includes('节点离线'))
    assert.ok(html.includes('待同步'))
    assert.ok(html.includes('Node &lt;1&gt; 离线或不可达'))
    assert.ok(html.includes('缺少主工作区 ID'))
    state.hostFilter = host.id
    assert.ok(renderSectionsHtml([], state).includes('Node &lt;2&gt; 离线或不可达'))
  }
  assert.ok(renderHostOptionsHtml([host], host.id).includes('Node &lt;2&gt; (0) · 离线'))
})

test('builds strict JSON-safe RPC payloads with explicit targetType isolation', () => {
  const openHome = buildOpenChatPayload({ id: 'b1', name: '示例学习助手', host: 'local' }, undefined)
  assert.equal('chatId' in openHome, false)
  assert.deepEqual(openHome, { targetType: 'bot', botName: '示例学习助手', botId: 'b1', host: 'local' })

  const openSpecific = buildOpenChatPayload({ id: 'b2', name: '示例阅读助手', host: '192.0.2.42' }, 'chat-123')
  assert.deepEqual(openSpecific, {
    targetType: 'chat',
    botName: '示例阅读助手',
    botId: 'b2',
    host: '192.0.2.42',
    chatId: 'chat-123'
  })

  const listPayload = buildListChatsPayload({ name: '示例音频助手', host: 'local' })
  assert.equal('includeAll' in listPayload, false)
  assert.deepEqual(listPayload, { botName: '示例音频助手', host: 'local' })

  const groupPayload = buildOpenGroupChatPayload({
    ...SAMPLE_SNAPSHOT.groups[0],
    memberSessions: [{ botId: 'b1', sessionId: 'bot-group-member-1' }]
  })
  assert.equal('memberSessions' in groupPayload, false)
  assert.equal('fallbackBotName' in groupPayload, false)
  assert.deepEqual(groupPayload, {
    targetType: 'group',
    groupId: 'db:group-demo',
    groupName: '示例项目团队',
    host: 'local',
    folderWorkspaceId: 'demo-group-workspace'
  })
  assert.equal(
    Object.values(groupPayload).some((v) => v === undefined),
    false
  )

  const minimalGroupPayload = buildOpenGroupChatPayload({
    id: 'db:remote-unsynced',
    name: undefined,
    host: undefined,
    folderWorkspaceId: undefined
  })
  assert.deepEqual(minimalGroupPayload, {
    targetType: 'group',
    groupId: 'db:remote-unsynced'
  })
  assert.equal('groupName' in minimalGroupPayload, false)
  assert.equal('host' in minimalGroupPayload, false)
  assert.equal('folderWorkspaceId' in minimalGroupPayload, false)
})

test('renders avatar placeholders with avatarKey, deduplicates list view with sequential numbering and pagination, and renders modal confirmation controls', () => {
  // 缺图但有 avatarKey 时输出可原地回填的占位容器
  const placeholder = renderAvatarInnerHtml(
    { id: 'b-missing', name: '缺图Bot', avatarKey: 'custom:b-missing', avatarVersion: '100-500', emoji: '⚡' },
    { avatarAssets: {} },
    {},
    false
  )
  assert.ok(placeholder.includes('avatar-placeholder'))
  assert.ok(placeholder.includes('data-avatar-key="custom:b-missing"'))
  assert.ok(placeholder.includes('data-avatar-version="100-500"'))

  // 同时在自定义分组与原生群聊中的成员在列表视图按 host::id 去重，并按分页连续编号
  const bot1 = SAMPLE_SNAPSHOT.groups[0].bots[0]
  const bot2 = SAMPLE_SNAPSHOT.groups[0].bots[1]
  const bot3 = SAMPLE_SNAPSHOT.soloBots[0]
  const multiSnap = {
    ...SAMPLE_SNAPSHOT,
    bots: [bot1, bot2, bot3],
    groups: [
      { id: 'cg-1', name: '自定义组', icon: '⚡', source: 'custom', botIds: [bot1.id], bots: [bot1], counts: { all: 1, waiting: 0, working: 1, idle: 0, paused: 0 } },
      SAMPLE_SNAPSHOT.groups[0]
    ]
  }
  const state = { ...createInitialPanelState('list'), loading: false, snapshot: multiSnap, page: 1, pageSize: 10 }
  const unique = getFilteredUniqueBots(multiSnap, state)
  assert.equal(unique.length, 3)

  const tableHtml = renderTableViewHtml(unique, state)
  assert.ok(tableHtml.includes('<th class="col-seq">序号</th>'))
  assert.ok(tableHtml.includes('<td class="col-seq">01</td>'))
  assert.ok(tableHtml.includes('<td class="col-seq">03</td>'))
  assert.ok(tableHtml.includes('10 条/页'))
  assert.ok(tableHtml.includes('20 条/页'))
  assert.ok(tableHtml.includes('50 条/页'))

  const paged = paginateList(Array.from({ length: 15 }, (_, i) => ({ id: `b-${i}` })), 2, 10)
  assert.equal(paged.totalPages, 2)
  assert.equal(paged.startIndex, 10)
  assert.equal(paged.items.length, 5)

  const groupOpts = renderGroupFilterOptionsHtml(multiSnap, 'cg-1')
  assert.ok(groupOpts.includes('自定义组 (1)'))
  assert.ok(groupOpts.includes('[群聊] 示例项目团队 (2)'))

  // 删除二次确认与远端会话浮层提示
  const mgrConfirm = renderManagerHtml(multiSnap.customGroups, multiSnap.bots, multiSnap, {}, 'group-custom', 'group-custom')
  assert.ok(mgrConfirm.includes('data-mgr-delete-confirm="group-custom"'))
  assert.ok(mgrConfirm.includes('确认删除'))

  const remoteDrawer = renderChatsDrawerHtml({ ...state, expandedChatsBot: bot2, expandedChats: [] })
  assert.ok(remoteDrawer.includes('点击卡片可在本机打开远端主工作区'))

  // 分组拖拽排序：支持把原生群聊拖到自定义分组之前，并渲染拖拽手柄
  const reordered = reorderGroupIds([], ['cg-1', 'db:group-demo', 'solo-bots'], 'db:group-demo', 'cg-1', 'before')
  assert.deepEqual(reordered, ['db:group-demo', 'cg-1', 'solo-bots'])
  const reorderedAfter = reorderGroupIds(reordered, ['db:group-demo', 'cg-1', 'solo-bots'], 'db:group-demo', 'solo-bots', 'after')
  assert.deepEqual(reorderedAfter, ['cg-1', 'solo-bots', 'db:group-demo'])
  const orderedSections = getVisibleSections(multiSnap, { ...createInitialPanelState('grid'), snapshot: multiSnap, groupOrder: reordered })
  assert.deepEqual(orderedSections.map((s) => s.id), ['db:group-demo', 'cg-1', 'solo-bots'])
  const dragHtml = renderSectionsHtml(orderedSections, { ...createInitialPanelState('grid'), loading: false, snapshot: multiSnap, groupOrder: reordered })
  assert.ok(dragHtml.includes(`data-drag-group="${CHATS_PARENT_COLLAPSE_KEY}"`))
  assert.ok(dragHtml.includes('data-drag-group="cg-1"'))
  assert.equal(dragHtml.includes('自定义分组'), false)
  assert.ok(dragHtml.indexOf(`data-group="${CHATS_PARENT_COLLAPSE_KEY}"`) < dragHtml.indexOf('data-group="cg-1"'))
})

test('renders flat top-level custom groups and equal-weight 群聊 collapsible row (section collapse, child list, member expand, idle/runtime status, free reordering)', () => {
  const b1 = SAMPLE_SNAPSHOT.groups[0].bots[0]
  const b2 = SAMPLE_SNAPSHOT.groups[0].bots[1]
  const b3 = SAMPLE_SNAPSHOT.soloBots[0]
  const b4 = { ...b3, id: 'b4', name: '前端成员', status: 'idle', roleLabel: '前端' }
  const b5 = { ...b3, id: 'b5', name: '后端成员', status: 'idle', roleLabel: '后端' }
  const snap = {
    ...SAMPLE_SNAPSHOT,
    bots: [b1, b2, b3, b4, b5],
    soloBots: [],
    groups: [
      { id: 'cg-public', name: '公共', icon: 'globe', source: 'custom', botIds: ['b1', 'b3'], bots: [b1, b3], counts: { all: 2, waiting: 0, working: 1, idle: 1, paused: 0 } },
      { id: 'cg-dev', name: '开发相关', icon: 'code', source: 'custom', botIds: ['b4', 'b5'], bots: [b4, b5], counts: { all: 2, waiting: 0, working: 0, idle: 2, paused: 0 } },
      {
        ...SAMPLE_SNAPSHOT.groups[0],
        id: 'db:workshop',
        name: '一号工坊群',
        icon: '👥',
        bots: [b1, b2, b3, b4, b5]
      },
      {
        ...SAMPLE_SNAPSHOT.groups[0],
        id: 'db:sync',
        name: '联调群',
        icon: '👥',
        bots: [b1, b4, b5]
      }
    ]
  }

  // ① 「群聊」一级行折叠态：无最外层「自定义分组」小标题，「公共」「开发相关」「群聊」平级同规格排在最外层，右侧展示聚合去重运行态（1 等你 + 1 运行中）
  const parentCollapsedState = {
    ...createInitialPanelState('grid'),
    loading: false,
    snapshot: snap,
    collapsed: { 'cg-public': true, 'cg-dev': false, [CHATS_PARENT_COLLAPSE_KEY]: true }
  }
  assert.equal(isChatParentOpen(parentCollapsedState.collapsed), false)
  const sections = getVisibleSections(snap, parentCollapsedState)
  const collapsedHtml = renderSectionsHtml(sections, parentCollapsedState)
  assert.equal(collapsedHtml.includes('自定义分组'), false)
  assert.equal(collapsedHtml.includes('section-kicker'), false)
  assert.equal(collapsedHtml.includes('s1-section-block'), false)
  assert.ok(collapsedHtml.includes('<span class="group-name s1-group-name">公共</span><span class="group-count s1-count">2</span>'))
  assert.ok(collapsedHtml.includes('<span class="group-name s1-group-name">开发相关</span><span class="group-count s1-count">2</span>'))
  assert.ok(collapsedHtml.includes('group-row-head s1-row-head chats-parent-head" data-toggle-chat-parent="1" role="button" tabindex="0" aria-expanded="false"'))
  assert.ok(collapsedHtml.includes(`<span class="group-glyph s1-glyph chat-parent-glyph">${S1_ICONS.chatGroup}</span>`))
  assert.ok(collapsedHtml.includes('<span class="group-name s1-group-name">群聊</span><span class="group-count s1-count">2</span>'))
  assert.equal((collapsedHtml.match(/>群聊</g) || []).length, 1)
  assert.equal(collapsedHtml.includes('chat-children-wrap'), false)
  assert.equal(collapsedHtml.includes('Orca 群聊'), false)
  assert.ok(collapsedHtml.includes('s1-chat-parent-group collapsed'))
  assert.equal(collapsedHtml.includes('chat-children-list'), false)
  assert.equal(collapsedHtml.includes('一号工坊群'), false)
  assert.ok(collapsedHtml.includes('1 等你'))
  assert.ok(collapsedHtml.includes('1 运行中'))

  // ①-b 全部空闲时，「群聊」一级折叠行右侧与自定义分组一致展示「全部空闲」
  const idleOnlySnap = {
    ...snap,
    groups: [
      {
        ...SAMPLE_SNAPSHOT.groups[0],
        id: 'db:idle-chat',
        name: '归档群',
        bots: [b4, b5]
      }
    ]
  }
  const idleCollapsedState = {
    ...createInitialPanelState('grid'),
    loading: false,
    snapshot: idleOnlySnap,
    collapsed: { [CHATS_PARENT_COLLAPSE_KEY]: true }
  }
  const idleHtml = renderSectionsHtml(getVisibleSections(idleOnlySnap, idleCollapsedState), idleCollapsedState)
  assert.ok(idleHtml.includes('<span class="group-name s1-group-name">群聊</span><span class="group-count s1-count">1</span>'))
  assert.ok(idleHtml.includes('<span class="s1-idle-status idle-status">全部空闲</span>'))

  // ①-c 全部一级分组平级支持任意穿插排序（如将「群聊」排在「公共」与「开发相关」之间）
  const interleavedOrder = ['cg-public', CHATS_PARENT_COLLAPSE_KEY, 'cg-dev']
  const interleavedHtml = renderSectionsHtml(sections, { ...parentCollapsedState, groupOrder: interleavedOrder })
  const idxPublic = interleavedHtml.indexOf('data-group="cg-public"')
  const idxChats = interleavedHtml.indexOf(`data-group="${CHATS_PARENT_COLLAPSE_KEY}"`)
  const idxDev = interleavedHtml.indexOf('data-group="cg-dev"')
  assert.ok(idxPublic >= 0 && idxChats > idxPublic && idxDev > idxChats)

  // ② 「群聊」一级行展开态：列出具体群聊行（叠层头像 + 摘要 + 常驻进群聊 ↗），默认不铺开成员卡片
  const parentExpandedState = {
    ...createInitialPanelState('grid'),
    loading: false,
    snapshot: snap,
    collapsed: { 'cg-public': true, 'cg-dev': true }
  }
  assert.equal(isChatParentOpen(parentExpandedState.collapsed), true)
  assert.equal(isChatChildOpen(parentExpandedState.collapsed, 'db:workshop'), false)
  const expandedHtml = renderSectionsHtml(sections, parentExpandedState)
  assert.ok(expandedHtml.includes('group-row-head s1-row-head chats-parent-head" data-toggle-chat-parent="1" role="button" tabindex="0" aria-expanded="true"'))
  assert.ok(expandedHtml.includes('chat-children-list'))
  assert.equal(expandedHtml.includes('chat-children-wrap'), false)
  assert.ok(expandedHtml.includes('一号工坊群'))
  assert.ok(expandedHtml.includes('联调群'))
  assert.ok(expandedHtml.includes('class="stack-more" style="width:25px;height:25px;">+2</span>'))
  assert.ok(expandedHtml.includes('data-open-group="db:workshop"'))
  assert.ok(expandedHtml.includes('data-open-group="db:sync"'))
  assert.equal(expandedHtml.includes('chat-child-members'), false)

  // ③ 点击具体群聊行展开成员卡片，另一群聊仍收拢，进群聊按钮常驻可用
  const deepExpandedState = {
    ...parentExpandedState,
    collapsed: { 'cg-public': true, 'cg-dev': true, 'db:workshop': false }
  }
  assert.equal(isChatChildOpen(deepExpandedState.collapsed, 'db:workshop'), true)
  assert.equal(isChatChildOpen(deepExpandedState.collapsed, 'db:sync'), false)
  const deepHtml = renderSectionsHtml(sections, deepExpandedState)
  assert.ok(deepHtml.includes('chat-child-members'))
  assert.ok(deepHtml.includes('data-open-bot="b1"'))
  assert.ok(deepHtml.includes('data-open-group="db:workshop"'))
  assert.equal(deepHtml.includes('👥'), false)

  // 群组筛选器支持 'chats' 聚合筛选全部群聊
  const chatsOnly = getVisibleSections(snap, { ...parentExpandedState, groupFilter: 'chats' })
  assert.deepEqual(chatsOnly.map((s) => s.id), ['db:workshop', 'db:sync'])
  const optsHtml = renderGroupFilterOptionsHtml(snap, 'chats')
  assert.ok(optsHtml.includes('<option value="chats" selected>群聊 (2)</option>'))
})

test('renders custom image/SVG group icons across main row, sidebar list, and picker button while keeping 12 presets backward compatible', () => {
  const customPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  assert.equal(isCustomImageIcon(customPng), true)
  assert.equal(isCustomImageIcon('javascript:alert(1)'), false)
  assert.equal(isCustomImageIcon('data:text/html;base64,PHNjcmlwdD4='), false)

  // 前端 SVG 上传清洗：拦截 script/foreignObject/onload/onerror/javascript:/外链 image href
  const dirtyUpload = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)"><script>evil()</script><foreignObject><div/></foreignObject><image href="https://evil.example/a.png"/><rect width="64" height="64" rx="14" fill="#2563eb" onerror="alert(2)"/></svg>`
  const cleanUploadUrl = sanitizeUploadedSvgText(dirtyUpload)
  assert.ok(cleanUploadUrl && cleanUploadUrl.startsWith('data:image/svg+xml;base64,'))
  const decodedUpload = Buffer.from(cleanUploadUrl.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  assert.equal(/<script|<foreignObject|<image|onload|onerror|evil\.example/i.test(decodedUpload), false)

  // 既有 12 款预设键全部向下兼容
  for (const preset of GROUP_ICONS) {
    assert.equal(resolveGroupIconId({ name: '测试组', icon: preset.id }), preset.id)
    assert.equal(resolveGroupIconValue({ name: '测试组', icon: preset.id }), preset.id)
    assert.ok(renderGroupGlyphInnerHtml({ name: '测试组', icon: preset.id }).includes('<svg'))
  }

  // 自定义图片图标在主面板折叠行 / 弹窗左侧分组列表 / 弹窗右侧图标触发按钮三处均通过 <img> 渲染并带 is-art 类
  const b1 = SAMPLE_SNAPSHOT.groups[0].bots[0]
  const customSnap = {
    ...SAMPLE_SNAPSHOT,
    bots: [b1],
    soloBots: [],
    groups: [
      { id: 'cg-art', name: '品牌创意', icon: customPng, source: 'custom', botIds: [b1.id], bots: [b1], counts: { all: 1, waiting: 0, working: 1, idle: 0, paused: 0 } },
      { id: 'cg-code', name: '开发相关', icon: 'code', source: 'custom', botIds: [], bots: [], counts: { all: 0, waiting: 0, working: 0, idle: 0, paused: 0 } }
    ],
    customGroups: [
      { id: 'cg-art', name: '品牌创意', icon: customPng, botIds: [b1.id] },
      { id: 'cg-code', name: '开发相关', icon: 'code', botIds: [] }
    ]
  }
  const mainState = { ...createInitialPanelState('grid'), loading: false, snapshot: customSnap }
  const mainHtml = renderSectionsHtml(getVisibleSections(customSnap, mainState), mainState)
  assert.ok(mainHtml.includes(`<span class="group-glyph s1-glyph is-art"><img class="group-custom-icon-img" src="${customPng}"`))

  const mgrHtml = renderManagerHtml(
    customSnap.customGroups,
    customSnap.bots,
    customSnap,
    {},
    'cg-art',
    null,
    'all',
    { iconPopoverGroupId: 'cg-art' }
  )
  assert.ok(mgrHtml.includes(`nav-glyph manager-nav-icon is-art"><img class="group-custom-icon-img" src="${customPng}"`))
  assert.ok(mgrHtml.includes('icon-picker-trigger open'))
  assert.ok(mgrHtml.includes(`icon-picker-glyph is-art"><img class="group-custom-icon-img" src="${customPng}"`))
  assert.equal(resolveGroupIconValue(customSnap.customGroups[0]), customPng)

  // 三合一图标选择浮层 3 个 Tab 完整结构核验（预设 / AI 生成含双预览与脱敏 API 配置 / 本地上传）
  assert.equal(AI_ICON_STYLES.length, 4)
  assert.ok(buildGroupInspirationPrompt('开发相关').includes('代码齿轮'))

  const presetPop = renderIconPickerPopoverHtml({ tab: 'preset', activeIconId: 'code', groupName: '开发相关', groupCount: 5 })
  assert.ok(presetPop.includes('预设图标'))
  assert.ok(presetPop.includes('AI 生成'))
  assert.ok(presetPop.includes('本地上传'))
  assert.equal((presetPop.match(/data-pick-icon="/g) || []).length, 12)

  const aiLoadingPop = renderIconPickerPopoverHtml({
    tab: 'ai',
    aiStatus: 'loading',
    aiStyle: 'vector',
    groupName: '公共',
    groupCount: 2,
    apiConfig: { mode: 'vector', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', hasApiKey: false, maskedApiKey: '' }
  })
  assert.ok(aiLoadingPop.includes('skeleton-square'))
  assert.ok(aiLoadingPop.includes('spin-ring'))
  assert.ok(aiLoadingPop.includes('正在调用本机 AI 实时创作图标'))
  assert.ok(aiLoadingPop.includes('45 秒'))
  assert.ok(aiLoadingPop.includes('当前：本机 AI 矢量模式（免配置）'))

  const aiErrorPop = renderIconPickerPopoverHtml({
    tab: 'ai',
    aiStatus: 'idle',
    aiError: '本机 AI 引擎调用失败（codex 调用超时（45秒）），请重试或配置生图 API Key',
    aiStyle: '3d',
    groupName: '公共',
    groupCount: 2
  })
  assert.ok(aiErrorPop.includes('ai-error-banner'))
  assert.ok(aiErrorPop.includes('本机 AI 引擎调用失败（codex 调用超时（45秒）），请重试或配置生图 API Key'))
  assert.equal(aiErrorPop.includes('preview-64-wrap'), false)

  const aiLocalReadyPop = renderIconPickerPopoverHtml({
    tab: 'ai',
    aiStatus: 'ready',
    aiStyle: 'cartoon',
    aiDataUrl: cleanUploadUrl,
    aiEngineLabel: '由本机 Codex AI 实时创作',
    groupName: '公共',
    groupCount: 2
  })
  assert.ok(aiLocalReadyPop.includes('data-ai-engine-source="1"'))
  assert.ok(aiLocalReadyPop.includes('由本机 Codex AI 实时创作'))

  const aiReadyPop = renderIconPickerPopoverHtml({
    tab: 'ai',
    aiStatus: 'ready',
    aiStyle: '3d',
    aiDataUrl: cleanUploadUrl,
    aiEngineLabel: '由生图 API（gpt-image-1）实时生成',
    groupName: '公共',
    groupCount: 2,
    apiConfigOpen: true,
    apiConfig: { mode: 'api', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', hasApiKey: true, maskedApiKey: 'sk-p****3210' }
  })
  assert.ok(aiReadyPop.includes('preview-64-wrap'))
  assert.ok(aiReadyPop.includes('mini-22-wrap'))
  assert.ok(aiReadyPop.includes('分组行 26px 缩略效果'))
  assert.ok(aiReadyPop.includes('由生图 API（gpt-image-1）实时生成'))
  assert.ok(aiReadyPop.includes('重新生成'))
  assert.ok(aiReadyPop.includes('使用此图标'))
  assert.ok(aiReadyPop.includes('当前：API 彩图模式（高清生图）'))
  assert.ok(aiReadyPop.includes('type="password"'))
  assert.ok(aiReadyPop.includes('sk-p****3210'))
  assert.equal(aiReadyPop.includes('api-config-panel hidden'), false)

  const uploadEmptyPop = renderIconPickerPopoverHtml({ tab: 'upload', groupName: '公共', groupCount: 2 })
  assert.ok(uploadEmptyPop.includes('upload-dropzone'))
  assert.ok(uploadEmptyPop.includes('PNG / JPG / WebP / SVG'))

  const uploadReadyPop = renderIconPickerPopoverHtml({ tab: 'upload', uploadDataUrl: customPng, groupName: '公共', groupCount: 2 })
  assert.ok(uploadReadyPop.includes('preview-64-wrap'))
  assert.ok(uploadReadyPop.includes('mini-22-wrap'))
  assert.ok(uploadReadyPop.includes('替换图片'))
  assert.ok(uploadReadyPop.includes('使用此图标'))
})
