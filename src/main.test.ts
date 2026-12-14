// Automated tests for Bot Command Center worker & data parsing logic.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  buildBotsSnapshot,
  findBotHomeFolderWorkspaceId,
  formatStatusBarSummary,
  inferBotStatus,
  parseBotChatsJson,
  parseBotListJson,
  parseBotListText,
  parseDbBotGroups,
  parseUnreachableHostsJson,
  type WorktreeRecord
} from './data'
import { activateWithDeps, deactivate, type WorkerDeps } from './main'
import {
  buildLocalAiCliInvocationArgs,
  buildLocalCliSvgPrompt,
  extractJsEntryFromShimContent,
  formatApiEngineLabel,
  formatLocalCliEngineLabel,
  LOCAL_AI_CLI_TIMEOUT_MS,
  maskApiKey,
  resolveLocalAiCliExecutable,
  resolveNodeExecutable,
  sanitizeCliDiagnosticReason,
  sanitizeCustomGroupIconForStorage,
  sanitizeSvg,
  svgToSafeDataUrl
} from './icon-engine'

const pairedHost = '192.0.2.42'
const pairedBot = { id: 'bot-b', name: '示例阅读助手', server: { name: pairedHost, on: pairedHost } }
const pairedHome: WorktreeRecord = {
  worktreeId: 'folder:paired-home',
  workspaceKind: 'folder-workspace',
  bot: pairedBot.name,
  botHome: true,
  hostId: 'local',
  environment: { id: 'env-1', name: pairedHost },
  address: { environment: 'env-1', worktree: 'folder:paired-home' }
}
const pairedInput = {
  targetType: 'bot' as const, botId: pairedBot.id, botName: pairedBot.name, host: pairedHost
}

function cliJson(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

async function mountRoutingWorker(runOrcaCli: WorkerDeps['runOrcaCli']) {
  return mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      remoteTimeoutMs: 50,
      readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [],
      runOrcaCli
    }),
    deactivate
  }, {
    host: mockHost({ results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true },
      'workspace.open': { opened: true }
    } })
  })
}

test('reports missing CLI, read error and confirmed empty roster separately, then recovers on refresh', async () => {
  const marker = '/private/example/secret'
  let fault: string | number | null = 'ENOENT'
  let bots: { name: string; id: string }[] = []
  let lists = 0
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') lists++
    if (fault != null) throw Object.assign(new Error(marker), { code: fault, stderr: marker })
    return cliJson(args[1] === 'list' ? { bots } : { worktrees: [] })
  })
  const read = () => worker.request('bots.snapshot', { force: true })
  const status = () => worker.host.callsOf('statusBar.update').at(-1) as { text: string; tone: string; tooltip: string }
  const missing = await read()
  assert.equal(lists, 1)
  assert.equal(missing.rosterError?.code, 'cli_unavailable')
  assert.equal(status().tone, 'warning')
  assert.ok(status().text.includes('CLI'))
  assert.equal(JSON.stringify(missing).includes(marker), false)
  assert.equal(await worker.command('bot-command-center.refresh'), missing.rosterError?.message)
  assert.equal(worker.posts.at(-1)?.event, 'bots.updated')
  for (fault of ['ETIMEDOUT', 1]) {
    const failed = await read()
    assert.equal(failed.rosterError?.code, 'read_failed')
    assert.ok(failed.rosterError?.message.includes('刷新'))
    assert.ok(status().text.includes('失败'))
    assert.equal(status().tooltip, failed.rosterError?.message)
    assert.equal(JSON.stringify(failed).includes(marker), false)
  }
  fault = null
  const empty = await read()
  assert.equal(empty.rosterError, undefined)
  assert.deepEqual(empty.warnings, [])
  assert.equal(status().text, '0 个 Bot')
  bots = [{ name: '示例', id: 'example' }]
  const recovered = await read()
  assert.equal(recovered.counts.all, 1)
  assert.equal(recovered.rosterError, undefined)
  assert.equal(status().text, '1 个 Bot')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('rejects unrecognized legacy output, but accepts a real text roster, explicit empty list and offline peer', async () => {
  let output = 'unexpected output'
  const worker = await mountRoutingWorker(async (args) => {
    if (args[0] === 'worktree') return cliJson({ worktrees: [] })
    return args.includes('--json') ? 'unsupported flag' : output
  })
  const read = () => worker.request('bots.snapshot', { force: true })
  assert.equal((await read()).rosterError?.code, 'read_failed')
  output = '"bot:示例" (claude)  id address: bot:example'
  assert.equal((await read()).counts.all, 1)
  output = 'No bots.'
  const empty = await read()
  assert.equal(empty.counts.all, 0)
  assert.equal(empty.rosterError, undefined)
  output += '\n\n"test-node": not reachable now, so its bots aren\'t listed.'
  const offline = await read()
  assert.equal(offline.rosterError, undefined)
  assert.deepEqual(offline.unreachableHosts, ['test-node'])
  assert.ok(String(await worker.command('bot-command-center.refresh')).includes('离线'))
  await worker.deactivate()
})

test('does not downgrade a failed or malformed structured roster to a zero count', async () => {
  let json = ''
  let textReads = 0
  const worker = await mountRoutingWorker(async (args) => {
    if (args[0] === 'worktree') return cliJson({ worktrees: [] })
    if (args.includes('--json')) return json
    textReads++
    return 'No bots.'
  })
  for (json of ['{"ok":false}', '{}', cliJson({ bots: [null, {}] })]) {
    const snapshot = await worker.request('bots.snapshot', { force: true })
    assert.equal(snapshot.rosterError?.code, 'read_failed')
  }
  assert.equal(textReads, 0)
  json = cliJson({ bots: [], unreachable: [pairedHost] })
  const snapshot = await worker.request('bots.snapshot', { force: true })
  assert.equal(snapshot.rosterError, undefined)
  assert.ok(snapshot.hosts[0].unreachable)
  assert.equal((worker.host.callsOf('statusBar.update').at(-1) as { text: string }).text, '有节点离线')
  await worker.deactivate()
})

test('retains visible Bots when status or one peer fails and never replays a failed focus', async () => {
  const local = { id: 'local-id', name: '示例本地' }
  const marker = '/private/example/failed'
  const opens: string[][] = []
  let code: string | number = 'ETIMEDOUT'
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') return cliJson({ bots: [local, pairedBot], unreachable: [pairedHost] })
    if (args[1] === 'ps') throw new Error(marker)
    if (args[2] !== 'open') return cliJson({ chats: [{ id: 'home', home: true }] })
    opens.push(args)
    throw Object.assign(new Error(marker), { code })
  })
  const snapshot = await worker.request('bots.snapshot', { force: true })
  assert.equal(snapshot.rosterError, undefined)
  assert.equal(snapshot.counts.all, 2)
  assert.equal(snapshot.soloBots.find(b => b.host === 'local')?.hostUnreachable, false)
  assert.equal(snapshot.soloBots.find(b => b.host === pairedHost)?.hostUnreachable, true)
  assert.equal(JSON.stringify(snapshot.warnings).includes(marker), false)
  for (code of ['ETIMEDOUT', 1]) {
    const before = opens.length
    const res = await worker.request('bots.openChat', { targetType: 'bot', botId: local.id, botName: local.name })
    assert.equal(res.code, 'open_failed')
    assert.equal(res.message?.includes(marker), false)
    assert.equal(opens.length, before + 1)
    assert.deepEqual(opens.at(-1), ['bot', 'chats', 'open', 'home', '--bot', local.name, '--focus', '--json'])
  }
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  await worker.deactivate()
})

for (const targetType of ['bot', 'chat'] as const) {
  test(`revalidates a local ${targetType} after 4263 ms but blocks timeout and identity mismatch`, async () => {
    const local = { id: 'local-id', name: '示例本地' }
    const chatId = targetType === 'bot' ? 'home' : 'history'
    const input = {
      targetType, host: 'local', botId: local.id, botName: local.name,
      ...(targetType === 'chat' ? { chatId } : {})
    }
    let elapsedMs = 4263
    let rosterId = local.id
    const limits: (number | undefined)[] = []
    const calls: string[][] = []
    const worker = await mountRoutingWorker(async (args, limit) => {
      calls.push(args)
      if (args[1] === 'list') {
        limits.push(limit)
        // Model the CLI deadline without sleeping or invoking a real command.
        if (limit !== undefined && elapsedMs > limit) throw Object.assign(new Error('timeout'), { killed: true })
        return cliJson({ bots: [{ ...local, id: rosterId }] })
      }
      if (args[2] === 'open') return cliJson({ focused: true, chatId: args[3] })
      return cliJson({ chats: [{ id: 'home', home: true }, { id: 'history' }] })
    })
    const result = await worker.request('bots.openChat', input)
    assert.deepEqual(result, { ok: true, targetType, chatId })
    assert.deepEqual(calls, [
      ['bot', 'list', '--json'],
      ['bot', 'chats', '--bot', local.name, '--json'],
      ['bot', 'chats', 'open', chatId, '--bot', local.name, '--focus', '--json']
    ])

    calls.length = 0
    elapsedMs = 8001
    const timeout = await worker.request('bots.openChat', input)
    assert.equal(timeout.ok, false)
    assert.equal(timeout.code, 'open_failed')
    elapsedMs = 4263
    rosterId = 'replacement'
    const mismatch = await worker.request('bots.openChat', input)
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.code, 'missing_bot')
    assert.deepEqual(limits, [8000, 8000, 8000])
    assert.deepEqual(calls, [['bot', 'list', '--json'], ['bot', 'list', '--json']])
    assert.equal(worker.host.callsOf('workspace.open').length, 0)
    await worker.deactivate()
  })
}

test('keeps the 2 second roster deadline for remote history and never falls back on timeout', async () => {
  const calls: { args: string[]; limit?: number }[] = []
  const worker = await mountRoutingWorker(async (args, limit) => {
    calls.push({ args, limit })
    throw Object.assign(new Error('timeout'), { killed: true })
  })
  const result = await worker.request('bots.openChat', { ...pairedInput, targetType: 'chat', chatId: 'history' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'open_failed')
  assert.deepEqual(calls, [{ args: ['bot', 'list', '--json'], limit: 2000 }])
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  await worker.deactivate()
})

test('requires a unique, addressable botHome on the exact node, never a child or group folder', () => {
  const identity = { id: pairedBot.id, name: pairedBot.name, host: pairedHost }
  const otherHost = { ...pairedHome, environment: { name: 'other' }, worktreeId: 'folder:other' }
  const child = { ...pairedHome, botHome: false, worktreeId: 'folder:child' }
  assert.equal(findBotHomeFolderWorkspaceId(identity, [otherHost, child, pairedHome]), 'paired-home')
  assert.equal(findBotHomeFolderWorkspaceId(identity, [otherHost, child]), null)
  assert.equal(findBotHomeFolderWorkspaceId(identity, [pairedHome, { ...pairedHome, bot: '同 ID 的其他 Bot' }]), null)
  assert.equal(findBotHomeFolderWorkspaceId(identity, [pairedHome, { ...pairedHome, worktreeId: 'folder:two' }]), null)
  for (const invalid of [
    { sourceHost: 'local' }, { environment: { id: 'local', name: 'local' } },
    { hostId: 'runtime:someone-else' }, { botId: 'different-bot' }, { bot: '示例阅读助手2' },
    { isArchived: true }, { botHome: false }, { workspaceKind: 'worktree' },
    { address: null }, { addressUnavailable: 'duplicate-folder-id' },
    { address: { worktree: 'folder:other' } }, { address: { environment: 'env-2', worktree: pairedHome.worktreeId } },
    { folderWorkspaceId: 'other' }, { worktreeId: 'folder:' }, { worktreeId: 'folder:folder:id' },
    { worktreeId: 'folder:bot-group-member-1' }, { worktreeId: 'repo::/folder' }
  ]) {
    assert.equal(findBotHomeFolderWorkspaceId(identity, [{ ...pairedHome, ...invalid }]), null)
  }
  assert.equal(findBotHomeFolderWorkspaceId(identity, [{
    ...pairedHome, worktreeId: undefined, folderWorkspaceId: 'paired-home', botId: pairedBot.id
  }]), 'paired-home')
  assert.deepEqual(parseUnreachableHostsJson(cliJson({ unreachable: ['Node A', { name: 'Node A' }, { on: 'Node B' }, '', 'local'] })), ['Node A', 'Node B'])
})

test('fetches once per reachable node, isolates timeouts and preserves local and offline state', async () => {
  const calls: string[] = []
  const local = { name: pairedBot.name, id: 'same-name-local' }
  const worker = await mountRoutingWorker(async (args, timeout) => {
    const node = args.includes('--environment') ? args[args.indexOf('--environment') + 1] : 'local'
    if (args[1] === 'list') return cliJson({
      bots: [
        local, pairedBot, { ...pairedBot, id: 'no-home', name: '无主工作区' },
        { ...pairedBot, id: 'offline', server: { on: 'env-offline', name: 'Offline Node' } },
        { ...pairedBot, id: 'timeout', server: { on: 'slow' } },
        { ...pairedBot, id: 'failure', server: { on: 'broken' } }
      ],
      unreachable: [{ name: 'Offline Node' }, { name: 'empty-node' }]
    })
    calls.push(node)
    if (node === 'local') return cliJson({ worktrees: [{
      bot: local.name, hostId: 'local', botHome: true, worktreeId: 'folder:here', agents: [{ state: 'waiting' }]
    }] })
    assert.equal(timeout, 50)
    if (node === 'slow') return new Promise<string>(() => {})
    if (node === 'broken') throw new Error('connection refused')
    return cliJson({ worktrees: [{ ...pairedHome, agents: [{ state: 'working' }] }] })
  })
  const snapshot = await worker.request('bots.snapshot', { force: true })
  assert.deepEqual(calls.sort(), [pairedHost, 'broken', 'local', 'slow'].sort())
  assert.deepEqual(snapshot.unreachableHosts?.sort(), ['broken', 'empty-node', 'env-offline', 'slow'])
  assert.ok(snapshot.hosts.some((h) => h.id === 'empty-node' && h.unreachable && h.count === 0))
  assert.ok(snapshot.hosts.some((h) => h.id === 'env-offline' && h.unreachable && h.count === 1))
  const byId = (id: string) => snapshot.soloBots.find((bot) => bot.id === id)
  assert.equal(byId(local.id)?.status, 'waiting')
  assert.equal(byId(local.id)?.folderWorkspaceId, 'here')
  assert.equal(byId(pairedBot.id)?.status, 'working')
  assert.equal(byId(pairedBot.id)?.folderWorkspaceId, 'paired-home')
  assert.equal(byId('no-home')?.hostUnreachable, false)
  assert.equal(byId('no-home')?.folderWorkspaceId, null)
  for (const id of ['timeout', 'failure', 'offline']) {
    assert.equal(byId(id)?.hostUnreachable, true)
    assert.equal(byId(id)?.folderWorkspaceId, null)
  }
  await worker.deactivate()
})

test('retries a transient roster read only on the requested node, within one budget, and opens once', async () => {
  const native = { id: pairedBot.id, name: pairedBot.name }
  for (const fault of ['timeout', 'exception', 'reset', 'incomplete']) {
    const calls: string[][] = []
    const limits: number[] = []
    let finishLate: ((raw: string) => void) | undefined
    const worker = await mountRoutingWorker(async (args, limit) => {
      calls.push(args)
      if (args[1] === 'ps') return cliJson({ worktrees: [pairedHome] })
      limits.push(limit ?? 0)
      if (calls.length === 1) {
        if (fault === 'timeout') return new Promise<string>((resolve) => {
          const watchdog = setTimeout(() => resolve(cliJson({ bots: [] })), 250)
          finishLate = (raw) => { clearTimeout(watchdog); resolve(raw) }
        })
        if (fault === 'exception') throw new Error('temporary read failure')
        if (fault === 'reset') throw Object.assign(new Error('reset'), { code: 'ECONNRESET' })
        return '{"ok":true,"result":'
      }
      // The same Bot on its own server has no server.on. Ignore forwarded peers.
      return cliJson({ bots: [native, { ...pairedBot, server: { on: 'elsewhere' } }] })
    })
    const result = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'paired-home' })
    finishLate?.(cliJson({ bots: [pairedBot] }))
    await Promise.resolve()
    assert.deepEqual(result, { ok: true, targetType: 'bot', workspaceId: 'folder:paired-home' })
    assert.deepEqual(calls, [
      ['bot', 'list', '--json'],
      ['bot', 'list', '--json', '--environment', pairedHost],
      ['worktree', 'ps', '--json', '--environment', pairedHost]
    ])
    assert.ok(limits.every((ms) => ms > 0) && limits[0] + limits[1] <= 50)
    assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'folder:paired-home' }])
    await worker.deactivate()
  }
})

test('never replaces a failed fresh roster with cached identity or retries a negative answer', async () => {
  const native = { name: pairedBot.name, id: pairedBot.id }
  const cases = [
    { first: 'throw', next: 'throw', code: 'open_failed', reads: 2 },
    { first: 'throw', next: 'hang', code: 'open_failed', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [], unreachable: [pairedHost] }), code: 'remote_host_unreachable', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [{ name: pairedBot.name }] }), code: 'missing_bot', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [{ ...native, id: 'replaced' }] }), code: 'missing_bot', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [{ ...native, server: { on: 'other' } }] }), code: 'missing_bot', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [{ ...native, client: { name: 'other' } }] }), code: 'missing_bot', reads: 2 },
    { first: 'throw', next: cliJson({ bots: [native, native] }), code: 'missing_bot', reads: 2 },
    { first: cliJson({ bots: [], unreachable: [pairedHost] }), code: 'remote_host_unreachable', reads: 1 },
    { first: cliJson({ bots: [{ ...pairedBot, id: 'different' }] }), code: 'missing_bot', reads: 1 },
    { first: cliJson({ bots: [] }), code: 'missing_bot', reads: 1 },
    { first: '{"ok":false}', code: 'open_failed', reads: 1 },
    { first: 'cli-denied', code: 'open_failed', reads: 1 },
    { first: 'denied', code: 'open_failed', reads: 1 }
  ]
  for (const scenario of cases) {
    let warmup = true
    const calls: string[][] = []
    const worker = await mountRoutingWorker(async (args) => {
      if (warmup) return args[1] === 'list' ? cliJson({ bots: [pairedBot] })
        : cliJson({ worktrees: args.includes('--environment') ? [pairedHome] : [] })
      calls.push(args)
      const reply = calls.length === 1 ? scenario.first : scenario.next
      if (reply === 'throw') throw new Error('temporary read failure')
      if (reply === 'hang') return new Promise<string>((resolve) => {
        setTimeout(() => resolve(cliJson({ bots: [native] })), 150)
      })
      if (reply === 'cli-denied') throw Object.assign(new Error('refused'), { stdout: '{"ok":false}' })
      if (reply === 'denied') throw Object.assign(new Error('denied'), { code: 'EACCES' })
      return reply ?? cliJson({ bots: [native] })
    })
    const snap = await worker.request('bots.snapshot', { force: true })
    assert.equal(snap.soloBots[0].folderWorkspaceId, 'paired-home')
    warmup = false
    const result = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'paired-home' })
    assert.equal(result.code, scenario.code)
    assert.equal(calls.length, scenario.reads)
    assert.ok(calls.every((args) => args[0] === 'bot' && args[1] === 'list'))
    assert.equal(worker.host.callsOf('workspace.open').length, 0)
    await worker.deactivate()
  }
})

test('revalidates Bot identity and workspace on click, refusing stale and forged panel data', async () => {
  let roster = [pairedBot]
  let homes = [pairedHome]
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') return cliJson({ bots: roster })
    if (args[1] === 'ps') return cliJson({ worktrees: args.includes('--environment') ? homes : [] })
    throw new Error('Unexpected chat fallback')
  })
  const snapshot = await worker.request('bots.snapshot', { force: true })
  const oldId = snapshot.soloBots[0].folderWorkspaceId
  assert.equal(oldId, 'paired-home')
  homes = [{ ...pairedHome, worktreeId: 'folder:replacement', address: undefined }]
  for (const folderWorkspaceId of [oldId!, 'folder:another-bot', 'folder:folder:replacement', '']) {
    const result = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'workspace_mismatch')
    assert.ok(result.message?.includes('刷新'))
  }
  for (const change of [{ botId: 'other-id' }, { botName: 'other-name' }, { host: 'other' }, { host: 'local' }]) {
    const result = await worker.request('bots.openChat', { ...pairedInput, ...change })
    assert.equal(result.code, 'missing_bot')
  }
  roster = [{ ...pairedBot, id: 'new-bot' }, pairedBot]
  assert.equal((await worker.request('bots.openChat', pairedInput)).code, 'missing_bot')
  roster = [pairedBot]
  homes = [{ ...pairedHome, botHome: false }]
  const missing = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'paired-home' })
  assert.equal(missing.code, 'missing_workspace_id')
  assert.ok(missing.message?.includes('主工作区 ID'))
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  homes = [pairedHome]
  const result = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'folder:paired-home' })
  assert.deepEqual(result, { ok: true, targetType: 'bot', workspaceId: 'folder:paired-home' })
  assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'folder:paired-home' }])
  await worker.deactivate()
})

test('reports unreachable nodes even with no Bot rows and rejects failed or malformed ps replies', async () => {
  let offline = true
  let output = ''
  let requests = 0
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') {
      return offline ? cliJson({ bots: [], unreachable: [{ name: pairedHost }] }) : cliJson({ bots: [pairedBot] })
    }
    requests++
    return output
  })
  const failed = await worker.request('bots.openChat', pairedInput)
  assert.equal(failed.code, 'remote_host_unreachable')
  assert.ok(failed.message?.includes('离线或不可达'))
  assert.equal(requests, 0)
  offline = false
  for (output of ['bad JSON', '{"ok":false,"result":{"worktrees":[]}}', '{}']) {
    const res = await worker.request('bots.openChat', pairedInput)
    assert.equal(res.code, 'remote_host_unreachable')
  }
  assert.equal(requests, 3)
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  await worker.deactivate()
})

test('never opens from a truncated or unverified Bot list and keeps malformed remote records isolated', async () => {
  let roster = cliJson({ bots: [pairedBot] })
  let page = cliJson({ worktrees: [pairedHome], truncated: true, totalCount: 400 })
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') return roster
    return args.includes('--environment') ? page : cliJson({ worktrees: [] })
  })
  const truncated = await worker.request('bots.openChat', pairedInput)
  assert.equal(truncated.code, 'missing_workspace_id')
  page = cliJson({ worktrees: [null, { ...pairedHome, agents: [null, { state: 1 }] }] })
  const snapshot = await worker.request('bots.snapshot', { force: true })
  assert.equal(snapshot.soloBots[0].folderWorkspaceId, 'paired-home')
  roster = '{"ok":false}'
  const unavailable = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'paired-home' })
  assert.equal(unavailable.code, 'open_failed')
  assert.ok(unavailable.message?.includes('无法核实'))
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  await worker.deactivate()
})

test('retries a truncated node page and requires the desktop to confirm workspace.open', async () => {
  const commands: string[][] = []
  const worker = await mountRoutingWorker(async (args) => {
    commands.push(args)
    if (args[1] === 'list') return cliJson({ bots: [pairedBot] })
    if (!args.includes('--limit')) return cliJson({ worktrees: [], truncated: true, totalCount: 101 })
    return cliJson({ worktrees: [pairedHome], truncated: false })
  })
  worker.host.respond('workspace.open', { opened: false })
  const failed = await worker.request('bots.openChat', pairedInput)
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'workspace_open_failed')
  // The real Host API schema rejects anything other than { opened: true }.
  assert.ok(failed.message?.includes('无法打开节点') && failed.message.includes('已同步到本机桌面端'))
  assert.deepEqual(commands[2], ['worktree', 'ps', '--json', '--environment', pairedHost, '--limit', '101'])
  assert.equal(commands.length, 3)
  assert.deepEqual(worker.host.callsOf('workspace.open'), [{ workspaceId: 'folder:paired-home' }])
  await worker.deactivate()
})

test('only reports focus for an exact active chat and never substitutes a paired workspace', async () => {
  const opens: string[][] = []
  let output = cliJson({ focused: false })
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') return cliJson({ bots: [pairedBot, { id: 'local-bot', name: '本机助手' }] })
    if (args[2] === 'open') {
      opens.push(args)
      return output
    }
    return cliJson({ chats: [
      { id: 'home', home: true },
      { id: 'history', home: false },
      { id: 'closed', closed: true },
      { id: 'hidden', lastAsked: 'You are responding in the shared group "private"' }
    ] })
  })
  const local = { targetType: 'bot' as const, botName: '本机助手', botId: 'local-bot', host: 'local' }
  const chat = { ...pairedInput, targetType: 'chat' as const, chatId: 'history' }
  for (const chatId of ['unknown', 'closed', 'hidden', '']) {
    const res = await worker.request('bots.openChat', { ...chat, chatId })
    assert.equal(res.code, 'no_active_chat')
    assert.ok(res.message?.includes('会话'))
  }
  const proxy = await worker.request('bots.openChat', { ...chat, chatId: 'chat:bot-group-member-secret' })
  assert.equal(proxy.code, 'group_proxy_session_blocked')
  const mixed = await worker.request('bots.openChat', { ...pairedInput, chatId: 'history' })
  assert.equal(mixed.code, 'invalid_target_type')
  assert.equal(opens.length, 0)
  for (const input of [local, chat]) {
    const res = await worker.request('bots.openChat', input)
    assert.equal(res.ok, false)
    assert.equal(res.code, 'focus_failed')
    assert.ok(res.message?.includes('未确认聚焦'))
  }
  assert.deepEqual(opens, [
    ['bot', 'chats', 'open', 'home', '--bot', local.botName, '--focus', '--json'],
    ['bot', 'chats', 'open', 'history', '--bot', pairedBot.name, '--focus', '--json', '--environment', pairedHost]
  ])
  for (output of [
    cliJson({}), cliJson({ focused: true, chatId: 'home' }), cliJson({ focused: true, opened: false }),
    cliJson({ focused: true, chat: { id: 'home' } }), 'not JSON', '{"ok":false}'
  ]) {
    const res = await worker.request('bots.openChat', chat)
    assert.equal(res.ok, false)
    assert.ok(res.message?.includes('会话'))
  }
  output = cliJson({ focused: true, chatId: 'history' })
  const history = await worker.request('bots.openChat', chat)
  assert.equal(history.ok, true)
  assert.equal(history.chatId, 'history')
  assert.ok(history.message?.includes('远端节点'))
  const localHistory = await worker.request('bots.openChat', { ...local, targetType: 'chat', chatId: 'history' })
  assert.deepEqual(localHistory, { ok: true, chatId: 'history', targetType: 'chat' })
  assert.equal(worker.host.callsOf('workspace.open').length, 0)
  await worker.deactivate()
})

test('parses bot list JSON and text fallback', () => {
  const jsonPayload = JSON.stringify({
    ok: true,
    result: {
      bots: [
        {
          id: 'bot-1',
          name: '示例项目团队开发者',
          agent: 'claude',
          paused: false,
          specialty: '开发示例组件',
          chats: { count: 3, home: true }
        },
        {
          id: 'bot-2',
          name: '示例阅读助手',
          agent: 'claude',
          paused: true,
          specialty: '整理示例文章',
          server: { name: '192.0.2.42', on: '192.0.2.42' }
        }
      ]
    }
  })

  const fromJson = parseBotListJson(jsonPayload)
  assert.equal(fromJson.length, 2)
  assert.equal(fromJson[0].host, 'local')
  assert.equal(fromJson[0].chatsCount, 3)
  assert.equal(fromJson[1].host, '192.0.2.42')
  assert.equal(fromJson[1].paused, true)

  const textPayload = [
    '"bot:示例音频助手" (claude)  id address: bot:id-audio',
    '  For: "整理音频样本"',
    '  Chats: 8 (Home plus 7 others)',
    '',
    '"bot:示例写作助手" (claude, paused)  id address: bot:id-writing',
    '  On: "192.0.2.42"; send with --on 192.0.2.42 --to "bot:示例写作助手"',
    '  For: "编写示例文案"'
  ].join('\n')

  const fromText = parseBotListText(textPayload)
  assert.equal(fromText.length, 2)
  assert.equal(fromText[0].id, 'id-audio')
  assert.equal(fromText[0].chatsCount, 8)
  assert.equal(fromText[1].paused, true)
  assert.equal(fromText[1].host, '192.0.2.42')
})

test('infers bot status from worktrees and live agent signals', () => {
  const bot = {
    id: 'b1',
    name: '示例音频助手',
    agent: 'claude',
    paused: false,
    specialty: '',
    host: 'local',
    hostLabel: '本机',
    chatsCount: 2,
    hasHomeChat: true
  }

  const wtWorking = [
    {
      worktreeId: 'folder:1',
      bot: '示例音频助手',
      hostId: 'local',
      unread: true,
      lastActivityAt: 1000,
      agents: [{ state: 'working', updatedAt: 2000 }]
    }
  ]
  const res1 = inferBotStatus(bot, wtWorking, [])
  assert.equal(res1.status, 'working')
  assert.equal(res1.unread, true)
  assert.equal(res1.lastActivityAt, 2000)

  // waiting/blocked outranks working
  const res2 = inferBotStatus(bot, wtWorking, [{ workspaceId: 'folder:1', state: 'blocked' }])
  assert.equal(res2.status, 'waiting')

  // paused bots always remain paused
  const pausedRes = inferBotStatus({ ...bot, paused: true }, wtWorking, [{ title: '示例音频助手', state: 'blocked' }])
  assert.equal(pausedRes.status, 'paused')
})

test('builds two-tier snapshot with custom groups taking precedence over db groups', () => {
  const rawBots = [
    {
      id: 'id-design',
      name: '示例项目团队设计师',
      agent: 'antigravity',
      paused: false,
      specialty: '产品规划与设计',
      host: 'local',
      hostLabel: '本机',
      chatsCount: 2,
      hasHomeChat: true
    },
    {
      id: 'id-dev',
      name: '示例项目团队开发者',
      agent: 'claude',
      paused: false,
      specialty: '开发',
      host: 'local',
      hostLabel: '本机',
      chatsCount: 2,
      hasHomeChat: true
    },
    {
      id: 'id-solo',
      name: '示例学习助手',
      agent: 'claude',
      paused: false,
      specialty: '外语练习',
      host: '192.0.2.42',
      hostLabel: '192.0.2.42',
      chatsCount: 1,
      hasHomeChat: true
    }
  ]

  const dbGroups = parseDbBotGroups(
    [
      {
        id: 'demo-group-1',
        record: JSON.stringify({
          id: 'demo-group-1',
          name: '示例项目组',
          hostId: 'local',
          folder: 'group-demo',
          folderWorkspaceId: 'demo-group-workspace',
          members: [
            { botId: 'id-design', sessionId: 'bot-group-member-1' },
            { botId: 'id-dev', sessionId: 'bot-group-member-2' }
          ],
          remoteMembers: []
        })
      }
    ],
    [
      {
        group_id: 'demo-group-1',
        latest: JSON.stringify({
          authorName: '示例项目团队开发者',
          text: '示例任务已完成',
          at: 1700000000000
        })
      }
    ]
  )

  const customGroups = [
    { id: 'group-custom', name: '自定义群组', icon: '🎬', botIds: ['id-design'] }
  ]

  const snapshot = buildBotsSnapshot({
    rawBots,
    localMetaById: new Map([
      ['id-design', { avatar: 'mascot:H2', avatarColor: '#c9b8e8' }],
      ['id-dev', { avatar: 'upload:avatar.png', avatarDataUrl: 'data:image/png;base64,AAAA', avatarKey: 'custom:id-dev' }]
    ]),
    localMetaByName: new Map(),
    avatarAssets: new Map([['mascot:H2', 'data:image/webp;base64,UklGRg==']]),
    worktrees: [],
    liveSignals: [{ title: '示例项目团队开发者', state: 'waiting' }],
    dbGroups,
    customGroups,
    now: 12345
  })

  assert.equal(snapshot.groups.length, 2)
  assert.equal(snapshot.groups[0].id, 'group-custom')
  assert.equal(snapshot.groups[0].canOpenGroupChat, false)
  assert.deepEqual(snapshot.groups[0].botIds, ['id-design'])
  assert.equal(snapshot.groups[0].bots[0].avatar, 'mascot:H2')
  assert.equal(snapshot.groups[0].bots[0].avatarKey, 'mascot:H2')
  assert.equal(snapshot.groups[0].bots[0].avatarColor, '#c9b8e8')
  assert.equal(snapshot.avatarAssets['mascot:H2'], 'data:image/webp;base64,UklGRg==')
  assert.equal(snapshot.groups[1].id, 'db:demo-group-1')
  assert.equal(snapshot.groups[1].canOpenGroupChat, true)
  assert.equal(snapshot.groups[1].folderWorkspaceId, 'demo-group-workspace')
  assert.equal(snapshot.groups[1].latestAuthor, '示例项目团队开发者')
  assert.equal(snapshot.groups[1].latestPreview, '示例任务已完成')
  assert.equal(snapshot.groups[1].memberSessions?.length, 2)
  // 原生群聊完整保留全部成员，不因成员被编入自定义分组而丢失
  assert.deepEqual(snapshot.groups[1].botIds, ['id-dev', 'id-design'])
  assert.equal(snapshot.nativeGroups.length, 1)
  assert.equal(snapshot.bots.length, 3)
  assert.equal(snapshot.groups[1].bots[0].avatarKey, 'custom:id-dev')
  assert.equal(snapshot.avatarAssets['custom:id-dev'], 'data:image/png;base64,AAAA')
  assert.equal(snapshot.groups[1].counts.waiting, 1)
  assert.equal(snapshot.soloBots.length, 1)
  assert.equal(snapshot.soloBots[0].id, 'id-solo')
  assert.equal(snapshot.hosts.length, 2)
  // 唯一 Bot 总数仍为 3，不重复计数
  assert.equal(snapshot.counts.all, 3)
  assert.equal(snapshot.counts.waiting, 1)
})

test('parses bot chats with home chat sorted first, filters group proxy sessions, and formats status bar summary', () => {
  const chats = parseBotChatsJson(
    JSON.stringify({
      ok: true,
      result: {
        chats: [
          {
            id: 'bot-group-member-demo-session-1',
            title: '示例项目团队',
            home: false,
            closed: false,
            lastActivityAt: 999,
            lastAsked: 'You are responding in the shared group "示例项目团队" as "示例项目团队设计师".'
          },
          { id: 'c2', title: '旧会话', home: false, closed: false, lastActivityAt: 100 },
          { id: 'c3', title: '新会话', home: false, closed: false, lastActivityAt: 500 },
          { id: 'c1', title: 'Home', home: true, closed: false, lastActivityAt: 200 }
        ]
      }
    })
  )
  assert.deepEqual(
    chats.map((c) => c.id),
    ['c1', 'c3', 'c2']
  )

  const s1 = formatStatusBarSummary({ all: 5, waiting: 2, working: 1, idle: 2, paused: 0 })
  assert.equal(s1.tone, 'warning')
  assert.equal(s1.text, '2 等你 · 1 运行')

  const s2 = formatStatusBarSummary({ all: 5, waiting: 0, working: 2, idle: 3, paused: 0 })
  assert.equal(s2.tone, 'success')
  assert.equal(s2.text, '2 个 Bot 工作中')
})

test('handles snapshot, saveCustomGroups, listChats, openChat, command and events with zero refusals', async () => {
  const cliCalls: string[][] = []
  const mockDeps: Partial<WorkerDeps> = {
    enablePolling: false,
    now: () => 1700000000000,
    readLocalBotMeta: async () => ({
      byId: new Map([['bot-a', { id: 'bot-a', name: '示例音频助手', avatar: 'mascot:P3' }]]),
      byName: new Map()
    }),
    readMascotAssets: async () => new Map([['mascot:P3', 'data:image/webp;base64,UklGRg==']]),
    readDbBotGroups: async () => [
      {
        id: 'db:group-1',
        rawId: 'group-1',
        name: '示例项目团队',
        icon: '👥',
        host: 'local',
        folder: 'group-demo',
        folderWorkspaceId: 'demo-group-workspace',
        memberKeys: ['bot-a'],
        memberSessions: [{ botId: 'bot-a', sessionId: 'bot-group-member-a1' }],
        latestPreview: '示例数据已就绪',
        latestAuthor: '示例音频助手',
        lastActivityAt: 1700000000000
      }
    ],
    runOrcaCli: async (args) => {
      cliCalls.push(args)
      if (args[0] === 'bot' && args[1] === 'list') {
        return JSON.stringify({
          ok: true,
          result: {
            bots: [
              {
                id: 'bot-a',
                name: '示例音频助手',
                agent: 'claude',
                paused: false,
                specialty: '音频样本',
                chats: { count: 2, home: true }
              },
              {
                id: 'bot-b',
                name: '示例阅读助手',
                agent: 'claude',
                paused: false,
                specialty: '整理示例文章',
                server: { name: '192.0.2.42', on: '192.0.2.42' }
              }
            ]
          }
        })
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        if (args.includes('--environment')) {
          return JSON.stringify({ ok: true, result: { worktrees: [pairedHome] } })
        }
        return JSON.stringify({
          ok: true,
          result: {
            worktrees: [
              {
                worktreeId: 'folder:audio-demo',
                bot: '示例音频助手',
                hostId: 'local',
                agents: [{ state: 'working' }]
              }
            ]
          }
        })
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return JSON.stringify({ ok: true, result: { focused: true } })
      }
      if (args[0] === 'bot' && args[1] === 'chats') {
        return JSON.stringify({
          ok: true,
          result: {
            chats: [
              { id: 'chat-home-1', title: 'Home', home: true, closed: false, lastActivityAt: 999 }
            ]
          }
        })
      }
      return '{}'
    }
  }

  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true },
      'workspace.open': { opened: true }
    }
  })

  const worker = await mountWorker(
    {
      default: (orca: OrcaWorkerApi) => activateWithDeps(orca, mockDeps),
      deactivate
    },
    { host }
  )

  const snap = await worker.request('bots.snapshot', { force: true })
  assert.equal(snap.counts.all, 2)
  assert.equal(snap.counts.working, 1)
  assert.equal(snap.groups.length, 1)
  assert.equal(snap.groups[0].canOpenGroupChat, true)
  assert.equal(snap.soloBots.length, 1)
  assert.equal(snap.avatarAssets['mascot:P3'], 'data:image/webp;base64,UklGRg==')
  assert.equal(host.callsOf('statusBar.update').length, 1)

  // Opening a DB group chat calls workspace.open directly and never triggers bot chats open CLI
  const callsBeforeGroup = cliCalls.length
  const openedGroup = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'db:group-1',
    groupName: '示例项目团队'
  })
  assert.equal(openedGroup.ok, true)
  assert.equal(openedGroup.targetType, 'group')
  assert.equal(openedGroup.workspaceId, 'folder:demo-group-workspace')
  assert.equal(cliCalls.length, callsBeforeGroup)
  const openWorkspaceCalls = host.callsOf('workspace.open')
  assert.equal(openWorkspaceCalls.length, 1)
  assert.deepEqual(openWorkspaceCalls[0], { workspaceId: 'folder:demo-group-workspace' })

  // Save custom group — 原生群聊保留，自定义分组并存，唯一成员数不重复计数
  const saved = await worker.request('bots.saveCustomGroups', {
    groups: [{ id: 'group-1', name: '示例自定义组', icon: '⚡', botIds: ['bot-a'] }]
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.snapshot.groups.length, 2)
  assert.equal(saved.snapshot.nativeGroups.length, 1)
  assert.equal(saved.snapshot.groups[0].name, '示例自定义组')
  assert.equal(saved.snapshot.groups[0].canOpenGroupChat, false)
  assert.equal(saved.snapshot.groups[1].id, 'db:group-1')
  assert.equal(saved.snapshot.groups[1].canOpenGroupChat, true)
  assert.equal(saved.snapshot.counts.all, 2)
  assert.equal(saved.snapshot.soloBots.length, 1)
  assert.ok(worker.posts.some((p) => p.event === 'bots.updated'))

  // Custom group refuses to open as shared group chat
  const customGroupRes = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'group-1',
    groupName: '示例自定义组'
  })
  assert.equal(customGroupRes.ok, false)
  assert.equal(customGroupRes.code, 'custom_group_not_chat')
  assert.equal(host.callsOf('workspace.open').length, 1)

  // Listing chats and opening a paired Bot's folder are distinct operations.
  const listed = await worker.request('bots.listChats', { botName: '示例阅读助手', host: '192.0.2.42' })
  assert.equal(listed.ok, true)
  assert.equal(listed.chats.length, 1)

  assert.equal(snap.soloBots[0].folderWorkspaceId, 'paired-home')
  const beforeClick = cliCalls.length
  const opened = await worker.request('bots.openChat', { ...pairedInput, folderWorkspaceId: 'paired-home' })
  assert.equal(opened.ok, true)
  assert.equal(opened.targetType, 'bot')
  assert.equal(opened.chatId, undefined)
  assert.equal(opened.workspaceId, 'folder:paired-home')
  assert.deepEqual(host.callsOf('workspace.open').at(-1), { workspaceId: 'folder:paired-home' })
  assert.deepEqual(cliCalls.slice(beforeClick), [
    ['bot', 'list', '--json'],
    ['worktree', 'ps', '--json', '--environment', pairedHost]
  ])

  // Trigger refresh command and agent status event
  const cmdMsg = await worker.command('bot-command-center.refresh')
  assert.equal(typeof cmdMsg, 'string')
  await worker.emit('agent.status.changed', {
    workspaceId: 'folder:audio-demo',
    paneKey: 'pane-1',
    title: '示例音频助手',
    state: 'blocked',
    receivedAt: 1700000001000
  })

  const afterEvent = await worker.request('bots.snapshot', { force: true })
  assert.equal(afterEvent.counts.waiting, 1)
  assert.deepEqual(worker.refusals, [])

  await worker.deactivate()
})

test('enforces strict targetType isolation and blocks group-member proxy session fallback', async () => {
  const cliCalls: string[][] = []
  const mockDeps: Partial<WorkerDeps> = {
    enablePolling: false,
    now: () => 1700000000000,
    readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
    readMascotAssets: async () => new Map(),
    readDbBotGroups: async () => [
      {
        id: 'db:demo-group-1',
        rawId: 'demo-group-1',
        name: '示例项目团队',
        icon: '👥',
        host: 'local',
        folder: 'group-demo',
        folderWorkspaceId: 'demo-group-workspace',
        memberKeys: ['bot-designer'],
        memberSessions: [{ botId: 'bot-designer', sessionId: 'bot-group-member-demo-designer' }],
        latestPreview: '示例任务已完成',
        latestAuthor: '示例项目团队开发者',
        lastActivityAt: 1700000000000
      },
      {
        id: 'db:remote-unsynced',
        rawId: 'remote-unsynced',
        name: '未同步远端群组',
        icon: '🌐',
        host: '192.0.2.42',
        folder: null,
        folderWorkspaceId: null,
        memberKeys: ['bot-proxy-only'],
        memberSessions: [{ botId: 'bot-proxy-only', sessionId: 'bot-group-member-only-1' }],
        latestPreview: null,
        latestAuthor: null,
        lastActivityAt: null
      }
    ],
    runOrcaCli: async (args) => {
      cliCalls.push(args)
      if (args[0] === 'bot' && args[1] === 'list') {
        return JSON.stringify({
          ok: true,
          result: {
            bots: [
              {
                id: 'bot-designer',
                name: '示例项目团队设计师',
                agent: 'antigravity',
                paused: false,
                specialty: '产品设计',
                chats: { count: 2, home: true }
              },
              {
                id: 'bot-proxy-only',
                name: '仅代理会话Bot',
                agent: 'claude',
                paused: false,
                specialty: '测试',
                chats: { count: 1, home: false }
              }
            ]
          }
        })
      }
      if (args[0] === 'worktree' && args[1] === 'ps') {
        return JSON.stringify({ ok: true, result: { worktrees: [] } })
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return JSON.stringify({ ok: true, result: { focused: true } })
      }
      if (args[0] === 'bot' && args[1] === 'chats') {
        const botName = args[args.indexOf('--bot') + 1]
        if (botName === '仅代理会话Bot') {
          return JSON.stringify({
            ok: true,
            result: {
              chats: [
                {
                  id: 'bot-group-member-only-1',
                  title: '示例项目团队',
                  home: false,
                  closed: false,
                  lastActivityAt: 1000
                }
              ]
            }
          })
        }
        return JSON.stringify({
          ok: true,
          result: {
            chats: [
              {
                id: 'bot-group-member-demo-designer',
                title: '示例项目团队',
                home: false,
                closed: false,
                lastActivityAt: 2000
              },
              {
                id: 'designer-home',
                title: 'Home',
                home: true,
                closed: false,
                lastActivityAt: 1000
              }
            ]
          }
        })
      }
      return '{}'
    }
  }

  let failWorkspaceOpen = false
  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true },
      'workspace.open': { opened: true }
    }
  })

  const worker = await mountWorker(
    {
      default: (orca: OrcaWorkerApi) => {
        const wrappedOrca: OrcaWorkerApi = {
          ...orca,
          host: {
            ...orca.host,
            call: (async (method: string, params?: unknown) => {
              if (method === 'workspace.open' && failWorkspaceOpen) {
                throw new Error('workspace not listed on desktop')
              }
              return (orca.host.call as (m: string, p?: unknown) => Promise<unknown>)(method, params)
            }) as OrcaWorkerApi['host']['call']
          }
        }
        activateWithDeps(wrappedOrca, mockDeps)
      },
      deactivate
    },
    { host }
  )

  const snap = await worker.request('bots.snapshot', { force: true })
  assert.equal(snap.groups.find((g) => g.id === 'db:demo-group-1')?.canOpenGroupChat, true)
  assert.equal(snap.groups.find((g) => g.id === 'db:remote-unsynced')?.canOpenGroupChat, false)
  cliCalls.length = 0

  // 1a. Group route opens real shared workspace via workspace.open and never invokes bot chats open CLI
  const groupRes = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'db:demo-group-1',
    groupName: '示例项目团队',
    folderWorkspaceId: 'demo-group-workspace'
  })
  assert.equal(groupRes.ok, true)
  assert.equal(groupRes.workspaceId, 'folder:demo-group-workspace')
  assert.equal(cliCalls.length, 0)
  assert.equal(host.callsOf('workspace.open').length, 1)

  // 1b. Missing folderWorkspaceId returns clear error and never falls back to member bot
  const missingWsRes = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'db:remote-unsynced',
    groupName: '未同步远端群组'
  })
  assert.equal(missingWsRes.ok, false)
  assert.equal(missingWsRes.code, 'missing_workspace_id')
  assert.ok(missingWsRes.message?.includes('缺少关联的群聊工作区 ID'))
  assert.equal(cliCalls.length, 0)
  assert.equal(host.callsOf('workspace.open').length, 1)

  // 1c. workspace.open failure returns clear error and never falls back to member bot or proxy session
  failWorkspaceOpen = true
  const failedWsRes = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'db:demo-group-1',
    groupName: '示例项目团队'
  })
  failWorkspaceOpen = false
  assert.equal(failedWsRes.ok, false)
  assert.equal(failedWsRes.code, 'workspace_open_failed')
  assert.ok(failedWsRes.message?.includes('workspace not listed on desktop'))
  assert.equal(cliCalls.length, 0)

  // 2. Group route rejects non-group targetType and proxy session IDs
  const wrongGroupTarget = await worker.request('bots.openGroupChat', {
    targetType: 'bot' as unknown as 'group',
    groupId: 'db:demo-group-1'
  })
  assert.equal(wrongGroupTarget.ok, false)
  assert.equal(wrongGroupTarget.code, 'invalid_target_type')

  const proxyAsGroup = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'bot-group-member-demo-designer'
  })
  assert.equal(proxyAsGroup.ok, false)
  assert.equal(proxyAsGroup.code, 'group_proxy_session_blocked')
  assert.equal(cliCalls.length, 0)

  // 3. Single-bot / chat route rejects targetType='group' and proxy session IDs
  const groupInChatRoute = await worker.request('bots.openChat', {
    targetType: 'group' as unknown as 'bot',
    botName: '示例项目团队设计师'
  })
  assert.equal(groupInChatRoute.ok, false)
  assert.equal(groupInChatRoute.code, 'invalid_target_type')

  const proxyInChatRoute = await worker.request('bots.openChat', {
    targetType: 'chat',
    botId: 'bot-designer',
    botName: '示例项目团队设计师',
    chatId: 'bot-group-member-demo-designer'
  })
  assert.equal(proxyInChatRoute.ok, false)
  assert.equal(proxyInChatRoute.code, 'group_proxy_session_blocked')
  assert.equal(cliCalls.length, 0)

  // 4. Bot with only a group proxy session refuses to open it as a single-bot chat
  const proxyOnlyBot = await worker.request('bots.openChat', {
    targetType: 'bot',
    botId: 'bot-proxy-only',
    botName: '仅代理会话Bot'
  })
  assert.equal(proxyOnlyBot.ok, false)
  assert.equal(proxyOnlyBot.code, 'no_active_chat')
  assert.equal(cliCalls.some((c) => c.includes('open')), false)

  // 5. Real single-bot open skips proxy sessions and opens Home Chat
  const realHome = await worker.request('bots.openChat', {
    targetType: 'bot',
    botName: '示例项目团队设计师'
  })
  assert.equal(realHome.ok, true)
  assert.equal(realHome.targetType, 'bot')
  assert.equal(realHome.chatId, 'designer-home')
  assert.ok(cliCalls.some((c) => c.includes('open') && c.includes('designer-home')))
  assert.equal(cliCalls.some((c) => c.includes('bot-group-member-')), false)

  await worker.deactivate()
})

test('preserves avatarKey without inline dataUrl, strips inline dataUrl from BotItem.avatar, and supports 512 KiB chunked avatar RPC up to 2 MiB', async () => {
  const twoMiB = new Uint8Array(2 * 1024 * 1024)
  for (let i = 0; i < twoMiB.length; i += 4096) {
    twoMiB[i] = (i / 4096) & 0xff
  }
  const overLimit = new Uint8Array(2 * 1024 * 1024 + 1)

  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      readLocalBotMeta: async () => ({
        byId: new Map([
          ['bot-key-only', { id: 'bot-key-only', name: '前端江叙白', avatarKey: 'custom:bot-key-only', avatarVersion: '170000-420000' }],
          ['bot-inline', { id: 'bot-inline', name: '内联头像Bot', avatar: 'data:image/png;base64,AAAA' }]
        ]),
        byName: new Map()
      }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [],
      readAvatarBuffer: async (key) => {
        if (key === 'custom:bot-key-only') return { bytes: twoMiB, mime: 'image/png', version: 'v-2m' }
        if (key === 'custom:too-big') return { bytes: overLimit, mime: 'image/png', version: 'v-big' }
        return null
      },
      runOrcaCli: async (args) => {
        if (args[1] === 'list') {
          return cliJson({
            bots: [
              { id: 'bot-key-only', name: '前端江叙白', agent: 'claude', specialty: '前端开发与原型设计' },
              { id: 'bot-inline', name: '内联头像Bot', agent: 'claude', specialty: '测试' }
            ]
          })
        }
        return cliJson({ worktrees: [] })
      }
    }),
    deactivate
  }, {
    host: mockHost({ results: { 'agents.list': { agents: [] }, 'statusBar.update': { ok: true } } })
  })

  const snap = await worker.request('bots.snapshot', { force: true })
  const keyOnly = snap.bots.find((b) => b.id === 'bot-key-only')
  const inlineBot = snap.bots.find((b) => b.id === 'bot-inline')
  assert.equal(keyOnly?.avatarKey, 'custom:bot-key-only')
  assert.equal(keyOnly?.avatarVersion, '170000-420000')
  assert.equal(keyOnly?.roleLabel, '前端')
  assert.equal(inlineBot?.avatar, 'inline-custom')
  assert.equal(inlineBot?.avatarKey, 'custom:bot-inline')

  // 分块拉取 2 MiB 文件，验证正好 4 块且完整重组字节一致
  const collected: number[] = []
  let offset = 0
  let chunks = 0
  while (true) {
    const res = await worker.request('bots.getAvatarChunk', { avatarKey: 'custom:bot-key-only', offset })
    assert.equal(res.ok, true)
    assert.equal(res.mime, 'image/png')
    assert.equal(res.version, 'v-2m')
    const decoded = Buffer.from(res.chunkBase64 || '', 'base64')
    for (let i = 0; i < decoded.length; i += 1) collected.push(decoded[i])
    chunks += 1
    if (res.done) break
    offset = res.nextOffset ?? 0
  }
  assert.equal(chunks, 4)
  assert.equal(collected.length, twoMiB.length)
  assert.equal(collected[0], twoMiB[0])
  assert.equal(collected[4096], twoMiB[4096])

  const tooBig = await worker.request('bots.getAvatarChunk', { avatarKey: 'custom:too-big' })
  assert.equal(tooBig.ok, false)
  assert.equal(tooBig.code, 'too_large')

  const missing = await worker.request('bots.getAvatarChunk', { avatarKey: 'custom:missing' })
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'not_found')

  const invalid = await worker.request('bots.getAvatarChunk', { avatarKey: '../etc/passwd' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid_key')

  await worker.deactivate()
})

test('keeps native groups intact when all members join custom groups and ignores done activity titles in taskSummary', () => {
  const rawBots = [
    { id: 'b1', name: '江叙白', agent: 'claude', paused: false, specialty: '前端界面开发', host: 'local', hostLabel: '本机', chatsCount: 2, hasHomeChat: true },
    { id: 'b2', name: '沈知秋', agent: 'claude', paused: false, specialty: '自动化测试', host: 'local', hostLabel: '本机', chatsCount: 1, hasHomeChat: true }
  ]
  const dbGroups = parseDbBotGroups([
    {
      id: 'g-native-1',
      record: JSON.stringify({
        id: 'g-native-1',
        name: '研发大群',
        folderWorkspaceId: 'ws-native-1',
        members: [{ botId: 'b1', sessionId: 'bot-group-member-1' }, { botId: 'b2', sessionId: 'bot-group-member-2' }]
      })
    },
    {
      id: 'g-native-2',
      record: JSON.stringify({
        id: 'g-native-2',
        name: '前端专项群',
        folderWorkspaceId: 'ws-native-2',
        members: [{ botId: 'b1', sessionId: 'bot-group-member-3' }]
      })
    }
  ])
  const customGroups = [{ id: 'cg-dev', name: '开发相关', icon: '⚡', botIds: ['local::b1', 'local::b2'] }]
  const worktrees: WorktreeRecord[] = [
    {
      worktreeId: 'folder:w1',
      bot: '江叙白',
      hostId: 'local',
      agents: [{ state: 'working', activity: { title: '改造科技蓝宫格视图' }, updatedAt: 2000 }]
    },
    {
      worktreeId: 'folder:w2',
      bot: '沈知秋',
      hostId: 'local',
      agents: [{ state: 'done', activity: { title: '上周已完成的历史任务' }, updatedAt: 1000 }]
    }
  ]

  const snap = buildBotsSnapshot({
    rawBots,
    localMetaById: new Map(),
    localMetaByName: new Map(),
    worktrees,
    liveSignals: [],
    dbGroups,
    customGroups,
    now: 5000
  })

  // 两个原生群聊都完整保留，且 b1 同时属于两个原生群聊和自定义分组，总成员数仍为 2
  assert.equal(snap.nativeGroups.length, 2)
  assert.equal(snap.groups.length, 3)
  assert.equal(snap.bots.length, 2)
  assert.equal(snap.counts.all, 2)
  assert.equal(snap.soloBots.length, 0)

  const b1 = snap.bots.find((b) => b.id === 'b1')!
  const b2 = snap.bots.find((b) => b.id === 'b2')!
  assert.deepEqual(b1.nativeGroupIds, ['db:g-native-1', 'db:g-native-2'])
  assert.equal(b1.customGroupId, 'cg-dev')
  assert.equal(b1.taskSummary, '改造科技蓝宫格视图')
  // 已完成的旧任务标题不得出现在空闲态摘要中，应回落到职责
  assert.equal(b2.status, 'idle')
  assert.equal(b2.taskSummary, '自动化测试')
})

test('toggles opening the command-center panel and hiding the right sidebar when status bar command is triggered', async () => {
  const calls: string[][] = []
  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true },
      'commands.run': { ran: true }
    }
  })
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [],
      runOrcaCli: async (args) => {
        calls.push(args)
        if (args[0] === 'plugin' && args[1] === 'open') {
          if (args[2] === 'local.bot-command-center') return JSON.stringify({ ok: false })
          return cliJson({ pluginKey: args[2], panelId: 'command-center' })
        }
        if (args[0] === 'plugin' && args[1] === 'list') {
          return cliJson({ plugins: [{ pluginKey: 'custom.bot-command-center' }] })
        }
        if (args[0] === 'bot' && args[1] === 'list') return cliJson({ bots: [] })
        return cliJson({ worktrees: [] })
      }
    }),
    deactivate
  }, { host })

  // 1. 面板未显示时点击：自动展开右侧边栏并切到 Bot 指挥台
  await worker.command('bot-command-center.refresh')
  assert.ok(calls.some((c) => c[0] === 'plugin' && c[1] === 'open' && c[2] === 'local.bot-command-center' && c[4] === 'command-center'))
  assert.ok(calls.some((c) => c[0] === 'plugin' && c[1] === 'list'))
  assert.ok(calls.some((c) => c[0] === 'plugin' && c[1] === 'open' && c[2] === 'custom.bot-command-center' && c[4] === 'command-center'))
  assert.equal(host.callsOf('commands.run').length, 0)

  // 2. 再次点击：面板已可见，自动隐藏右侧边栏
  const hideMsg = await worker.command('bot-command-center.refresh')
  assert.equal(hideMsg, '已收起 Bot 指挥台')
  assert.deepEqual(host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])

  // 3. 面板上报可见后再点击：同样自动隐藏
  await worker.request('bots.panelVisibility', { visible: true })
  await worker.command('bot-command-center.refresh')
  assert.equal(host.callsOf('commands.run').length, 2)

  // 4. 面板上报隐藏后再点击：重新展开
  await worker.request('bots.panelVisibility', { visible: false })
  const openCountBefore = calls.filter((c) => c[0] === 'plugin' && c[1] === 'open').length
  await worker.command('bot-command-center.refresh')
  assert.equal(calls.filter((c) => c[0] === 'plugin' && c[1] === 'open').length, openCountBefore + 1)

  await worker.deactivate()
})

test('keeps right sidebar open on Bot Command Center after opening bot chat, history chat, or group chat with dynamic plugin key', async () => {
  const pluginOpenCalls: string[][] = []
  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true },
      'workspace.open': { opened: true },
      'commands.run': { ran: true }
    }
  })
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      keepPanelOpenOnSwitch: true,
      keepPanelOpenDelaysMs: [15, 60],
      keepPanelOpenWindowMs: 400,
      pluginId: 'bot-command-center',
      readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [
        {
          id: 'db:workshop',
          rawId: 'workshop',
          name: '一号工坊群',
          icon: 'chatGroup',
          host: 'local',
          folder: 'workshop',
          folderWorkspaceId: 'ws-workshop',
          memberKeys: ['bot-fe'],
          memberSessions: [],
          latestPreview: null,
          latestAuthor: null,
          lastActivityAt: null
        }
      ],
      runOrcaCli: async (args) => {
        if (args[0] === 'plugin' && args[1] === 'open') {
          pluginOpenCalls.push(args)
          if (args[2] === 'local.bot-command-center') return JSON.stringify({ ok: false })
          return cliJson({ pluginKey: args[2], panelId: args[4] })
        }
        if (args[0] === 'plugin' && args[1] === 'list') {
          return cliJson({ plugins: [{ pluginKey: 'team.bot-command-center', id: 'bot-command-center' }] })
        }
        if (args[0] === 'bot' && args[1] === 'list') {
          return cliJson({ bots: [{ id: 'bot-fe', name: '前端 江叙白', agent: 'claude' }] })
        }
        if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
          return cliJson({ focused: true, chatId: args[3] })
        }
        if (args[0] === 'bot' && args[1] === 'chats') {
          return cliJson({ chats: [{ id: 'chat-home', title: 'Home', home: true, closed: false }] })
        }
        return cliJson({ worktrees: [] })
      }
    }),
    deactivate
  }, { host })

  // 1. 打开本机 Bot 会话后，自动动态解析非 local 前缀插件键并保持右侧栏展开
  const resBot = await worker.request('bots.openChat', {
    targetType: 'bot',
    botId: 'bot-fe',
    botName: '前端 江叙白',
    host: 'local'
  })
  assert.equal(resBot.ok, true)
  await new Promise((r) => setTimeout(r, 90))
  assert.ok(pluginOpenCalls.some((c) => c[2] === 'team.bot-command-center' && c[4] === 'command-center'))

  // 2. 保护窗口内若切工作区导致面板隐藏（panelVisibility=false），自动补发重开
  const beforeVisibility = pluginOpenCalls.length
  await worker.request('bots.panelVisibility', { visible: false })
  await new Promise((r) => setTimeout(r, 95))
  assert.ok(pluginOpenCalls.length > beforeVisibility)

  // 3. 打开群聊后同样自动保持右侧栏展开在 Bot 指挥台
  const beforeGroup = pluginOpenCalls.length
  const resGroup = await worker.request('bots.openGroupChat', {
    targetType: 'group',
    groupId: 'db:workshop',
    groupName: '一号工坊群'
  })
  assert.equal(resGroup.ok, true)
  await new Promise((r) => setTimeout(r, 45))
  assert.ok(pluginOpenCalls.length > beforeGroup)

  await worker.deactivate()
})

test('aggregates cross-workspace active child workers (parentPaneKey / activity.childOf, multi-level, cycle-safe, proxy-seeded) and realtime paneKey signals into Bot status', async () => {
  const feBot = {
    id: 'bot-fe',
    name: '前端 江叙白',
    agent: 'claude',
    paused: false,
    specialty: '前端页面与交互',
    host: 'local',
    hostLabel: '本机',
    chatsCount: 1,
    hasHomeChat: true
  }
  const qaBot = {
    id: 'bot-qa',
    name: '测试 沈知秋',
    agent: 'claude',
    paused: false,
    specialty: '自动化测试',
    host: 'local',
    hostLabel: '本机',
    chatsCount: 1,
    hasHomeChat: true
  }

  const dbGroups = parseDbBotGroups([
    {
      id: 'g-workshop',
      record: JSON.stringify({
        id: 'g-workshop',
        name: '一号工坊群',
        folderWorkspaceId: 'ws-workshop',
        members: [
          { botId: 'bot-fe', sessionId: 'bot-group-member-fe-001' },
          { botId: 'bot-qa', sessionId: 'bot-group-member-qa-001' }
        ]
      })
    }
  ])

  // 场景 A：前端 Bot 自身 Home 为 done，但其在项目工作区派出的子 Worker 正在 working（仅通过 activity.childOf 关联）
  // 测试 Bot 自身 Home 为 done，但经两级子 Worker（proxy -> child1 done -> grandchild waiting）处于 waiting，且包含环路防死循环
  const worktrees: WorktreeRecord[] = [
    {
      worktreeId: 'folder:fe-home',
      bot: '前端 江叙白',
      botHome: true,
      hostId: 'local',
      lastActivityAt: 1000,
      agents: [
        {
          paneKey: 'structured-agent-session-fe-root:1',
          parentPaneKey: null,
          state: 'done',
          conversationName: '前端 江叙白',
          activity: { status: 'done', title: 'Home' },
          updatedAt: 1000
        }
      ]
    },
    {
      worktreeId: 'folder:qa-home',
      bot: '测试 沈知秋',
      botHome: true,
      hostId: 'local',
      lastActivityAt: 1000,
      agents: [
        {
          paneKey: 'structured-agent-session-qa-root:1',
          parentPaneKey: null,
          state: 'done',
          conversationName: '测试 沈知秋',
          activity: { status: 'done', title: 'Home' },
          updatedAt: 1000
        }
      ]
    },
    {
      worktreeId: 'repo-1::E:/Project/github/orca-bot-center',
      bot: null,
      hostId: 'local',
      lastActivityAt: 5000,
      agents: [
        {
          paneKey: 'structured-agent-session-fe-child:2',
          parentPaneKey: null,
          state: 'working',
          conversationName: '4 项打包落地 Bot 指挥台',
          activity: {
            status: 'working',
            title: '4 项打包落地 Bot 指挥台',
            childOf: 'structured-agent-session-fe-root:1'
          },
          updatedAt: 5000
        },
        // 一级子 Worker 源自群聊 proxy session，已 done
        {
          paneKey: 'structured-agent-session-qa-child1:2',
          parentPaneKey: 'structured-agent-session-bot-group-member-qa-001:abc',
          state: 'done',
          activity: { status: 'done', title: '一级任务完成' },
          updatedAt: 2000
        },
        // 二级孙 Worker 处于 waiting/blocked，应优先聚合为 waiting
        {
          paneKey: 'structured-agent-session-qa-grandchild:3',
          parentPaneKey: 'structured-agent-session-qa-child1:2',
          state: 'blocked',
          activity: { status: 'waiting', title: '等待确认回归用例结果' },
          updatedAt: 6000
        },
        // 环路节点（A <-> B），测试防环不死循环
        {
          paneKey: 'cycle-a',
          parentPaneKey: 'cycle-b',
          state: 'working',
          activity: { status: 'working', title: '环路任务A' },
          updatedAt: 9000
        },
        {
          paneKey: 'cycle-b',
          parentPaneKey: 'cycle-a',
          state: 'working',
          activity: { status: 'working', title: '环路任务B' },
          updatedAt: 9000
        }
      ]
    }
  ]

  const snap = buildBotsSnapshot({
    rawBots: [feBot, qaBot],
    localMetaById: new Map(),
    localMetaByName: new Map(),
    worktrees,
    liveSignals: [],
    dbGroups,
    customGroups: [{ id: 'cg-dev', name: '开发相关', icon: 'code', botIds: ['local::bot-fe', 'local::bot-qa'] }],
    now: 10000
  })

  const fe = snap.bots.find((b) => b.id === 'bot-fe')!
  const qa = snap.bots.find((b) => b.id === 'bot-qa')!
  assert.equal(fe.status, 'working')
  assert.equal(fe.taskSummary, '4 项打包落地 Bot 指挥台')
  assert.equal(qa.status, 'waiting')
  assert.equal(qa.taskSummary, '等待确认回归用例结果')
  assert.equal(snap.counts.working, 1)
  assert.equal(snap.counts.waiting, 1)
  assert.equal(snap.counts.idle, 0)
  // 自定义分组与原生群聊统计均同步反映
  assert.equal(snap.groups[0].counts.working, 1)
  assert.equal(snap.groups[0].counts.waiting, 1)
  assert.equal(snap.nativeGroups[0].counts.working, 1)
  assert.equal(snap.nativeGroups[0].counts.waiting, 1)

  const summary = formatStatusBarSummary(snap.counts)
  assert.equal(summary.tone, 'warning')
  assert.equal(summary.text, '1 等你 · 1 运行')

  // 场景 B：worker 运行时收到子 Worker 的 agent.status.changed（按 paneKey 实时命中刷新）
  let childState: 'done' | 'working' = 'done'
  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      now: () => 20000,
      readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [],
      runOrcaCli: async (args) => {
        if (args[0] === 'bot' && args[1] === 'list') {
          return cliJson({ bots: [{ id: 'bot-fe', name: '前端 江叙白', agent: 'claude' }] })
        }
        return cliJson({
          worktrees: [
            {
              worktreeId: 'folder:fe-home',
              bot: '前端 江叙白',
              botHome: true,
              hostId: 'local',
              agents: [{ paneKey: 'fe-home-pane', state: 'done' }]
            },
            {
              worktreeId: 'repo::child-ws',
              bot: null,
              hostId: 'local',
              agents: [{ paneKey: 'fe-child-pane', parentPaneKey: 'fe-home-pane', state: childState }]
            }
          ]
        })
      }
    }),
    deactivate
  }, { host })

  const beforeSignal = await worker.request('bots.snapshot', { force: true })
  assert.equal(beforeSignal.bots[0].status, 'idle')

  // 仅通过子 Worker 的 paneKey 发来实时 working 信号（无 Bot 名称、无 botHome workspaceId）
  await worker.emit('agent.status.changed', {
    workspaceId: 'repo::child-ws',
    paneKey: 'fe-child-pane',
    title: '正在执行跨工作区构建任务',
    state: 'working',
    receivedAt: 20000
  })

  const afterSignal = await worker.request('bots.snapshot', { force: true })
  assert.equal(afterSignal.bots[0].status, 'working')
  assert.equal(afterSignal.bots[0].taskSummary, '正在执行跨工作区构建任务')
  assert.equal(afterSignal.counts.working, 1)
  assert.equal((host.callsOf('statusBar.update').at(-1) as { text: string }).text, '1 个 Bot 工作中')

  childState = 'done'
  await worker.deactivate()
})

test('sanitizes untrusted SVGs by stripping script, foreignObject, event handlers, javascript: URLs, and external image hrefs', () => {
  const maliciousSvg = `
    \`\`\`svg
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)">
      <script>window.pwn = true</script>
      <foreignObject width="64" height="64"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)"/></body></foreignObject>
      <image href="https://evil.example/tracker.png" xlink:href="https://evil.example/tracker2.png" width="64" height="64"/>
      <a href="javascript:alert(3)"><rect x="0" y="0" width="64" height="64" rx="14" fill="#2563eb" onclick="alert(4)"/></a>
      <defs>
        <linearGradient id="okGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop stop-color="#2563eb"/>
          <stop offset="1" stop-color="#38bdf8"/>
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#okGrad)" style="background:url(https://evil.example/x)"/>
      <circle cx="32" cy="32" r="14" fill="#ffffff" onerror="alert(5)"/>
      <path d="M10 10L50 50" stroke="url(https://evil.example/s)" stroke-width="2"/>
    </svg>
    \`\`\`
  `
  const cleaned = sanitizeSvg(maliciousSvg)
  assert.ok(cleaned)
  assert.equal(/<script/i.test(cleaned), false)
  assert.equal(/<foreignObject/i.test(cleaned), false)
  assert.equal(/<image/i.test(cleaned), false)
  assert.equal(/\bon[a-z]+\s*=/i.test(cleaned), false)
  assert.equal(/javascript:/i.test(cleaned), false)
  assert.equal(/evil\.example/i.test(cleaned), false)
  assert.ok(cleaned.includes('fill="url(#okGrad)"'))
  assert.ok(cleaned.includes('<circle cx="32" cy="32" r="14" fill="#ffffff"/>'))

  const safeDataUrl = svgToSafeDataUrl(maliciousSvg)
  assert.ok(safeDataUrl && safeDataUrl.startsWith('data:image/svg+xml;base64,'))
  const decoded = Buffer.from(safeDataUrl.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  assert.equal(/<script|<foreignObject|<image|onload|onerror|javascript:|evil\.example/i.test(decoded), false)

  // 纯恶意无几何图形 SVG 必须被拒绝
  assert.equal(sanitizeSvg('<svg><script>alert(1)</script></svg>'), null)
  assert.equal(sanitizeCustomGroupIconForStorage('data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4='), 'layers')

  // 超时常量、变体 prompt 与敏感路径/密钥脱敏校验
  assert.equal(LOCAL_AI_CLI_TIMEOUT_MS, 45_000)
  const p1 = buildLocalCliSvgPrompt('金色火箭发射', '3d', '冲刺组', 0)
  const p2 = buildLocalCliSvgPrompt('金色火箭发射', '3d', '冲刺组', 1)
  assert.ok(p1.includes('Variation #1'))
  assert.ok(p2.includes('Variation #2: use a fresh composition, distinct silhouette and color palette from previous attempts'))
  assert.notEqual(p1, p2)

  const redactedDiag = sanitizeCliDiagnosticReason(
    'Failed at D:\\Program Files\\nodejs\\codex.cmd with Bearer secret-token-123456 and sk-abcd1234efgh5678'
  )
  assert.equal(redactedDiag.includes('D:\\Program'), false)
  assert.equal(redactedDiag.includes('secret-token-123456'), false)
  assert.equal(redactedDiag.includes('sk-abcd1234efgh5678'), false)
})

test('resolves Windows .cmd/.ps1 shims to real node.exe + JS entry without ever executing .cmd or misusing Electron binary', async () => {
  const winFiles = new Set([
    'D:\\Program Files\\nodejs\\v24.13.0\\node.exe',
    'D:\\Program Files\\nodejs\\v24.13.0\\node_global\\codex.cmd',
    'D:\\Program Files\\nodejs\\v24.13.0\\node_global\\node_modules\\@openai\\codex\\bin\\codex.js',
    'C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\Orca.exe',
    'C:\\Tools\\bin\\claude.exe'
  ].map((p) => p.toLowerCase()))

  const codexCmdContent = [
    '@ECHO off',
    'SET dp0=%~dp0',
    'endLocal & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'
  ].join('\r\n')

  const statFile = async (p: string) => {
    if (winFiles.has(p.toLowerCase())) return { isFile: () => true }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  }
  const readTextFile = async (p: string) => {
    if (p.toLowerCase().endsWith('codex.cmd')) return codexCmdContent
    throw new Error('ENOENT')
  }

  // 1. Electron 宿主环境下，resolveNodeExecutable 绝不返回 Orca.exe，而是定位真实 PATH 中的 node.exe
  const nodeExe = await resolveNodeExecutable({
    platform: 'win32',
    isElectron: true,
    execPath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\Orca.exe',
    pathEnv: 'C:\\Tools\\bin;D:\\Program Files\\nodejs\\v24.13.0;D:\\Program Files\\nodejs\\v24.13.0\\node_global',
    statFile
  })
  assert.equal(nodeExe, 'D:\\Program Files\\nodejs\\v24.13.0\\node.exe')

  // 2. 解析 codex.cmd -> node.exe + codex.js，绝不直接对 .cmd 调 execFile
  const extracted = extractJsEntryFromShimContent(codexCmdContent, 'D:\\Program Files\\nodejs\\v24.13.0\\node_global')
  assert.deepEqual(extracted, ['D:\\Program Files\\nodejs\\v24.13.0\\node_global\\node_modules\\@openai\\codex\\bin\\codex.js'])

  const resolvedCodex = await resolveLocalAiCliExecutable('codex', {
    platform: 'win32',
    isElectron: true,
    execPath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\Orca.exe',
    pathEnv: 'C:\\Tools\\bin;D:\\Program Files\\nodejs\\v24.13.0;D:\\Program Files\\nodejs\\v24.13.0\\node_global',
    statFile,
    readTextFile
  })
  assert.equal(resolvedCodex.ok, true)
  if (resolvedCodex.ok) {
    assert.equal(resolvedCodex.resolvedType, 'node-script')
    assert.equal(resolvedCodex.command, 'D:\\Program Files\\nodejs\\v24.13.0\\node.exe')
    assert.equal(resolvedCodex.command.toLowerCase().endsWith('.cmd'), false)
    assert.deepEqual(resolvedCodex.prefixArgs, [
      'D:\\Program Files\\nodejs\\v24.13.0\\node_global\\node_modules\\@openai\\codex\\bin\\codex.js'
    ])
  }

  // 3. 真实 .exe 存在时直接优先使用 .exe
  const resolvedClaude = await resolveLocalAiCliExecutable('claude', {
    platform: 'win32',
    isElectron: true,
    execPath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\Orca.exe',
    pathEnv: 'C:\\Tools\\bin;D:\\Program Files\\nodejs\\v24.13.0',
    statFile,
    readTextFile
  })
  assert.equal(resolvedClaude.ok, true)
  if (resolvedClaude.ok) {
    assert.equal(resolvedClaude.resolvedType, 'exe')
    assert.equal(resolvedClaude.command, 'C:\\Tools\\bin\\claude.exe')
    assert.deepEqual(resolvedClaude.prefixArgs, [])
  }

  // 4. Codex 规范静默高速调用参数校验
  const codexArgs = buildLocalAiCliInvocationArgs('codex', 'draw rocket', 'C:\\Temp\\out.svg.txt')
  assert.deepEqual(codexArgs, [
    'exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    '-c',
    'model_reasoning_effort=low',
    '-o',
    'C:\\Temp\\out.svg.txt',
    'draw rocket'
  ])

  // 5. 来源标签格式化校验
  assert.equal(formatLocalCliEngineLabel('codex'), '由本机 Codex AI 实时创作')
  assert.equal(formatLocalCliEngineLabel('gemini'), '由本机 Gemini AI 实时创作')
  assert.equal(formatLocalCliEngineLabel('claude'), '由本机 Claude AI 实时创作')
  assert.equal(formatApiEngineLabel('gpt-image-1'), '由生图 API（gpt-image-1）实时生成')
})

test('stores icon API config in storage:own with strict key masking and never returns plaintext API keys', async () => {
  const secretKey = 'sk-proj-supersecret-9876543210'
  const worker = await mountRoutingWorker(async (args) => {
    if (args[1] === 'list') return cliJson({ bots: [] })
    return cliJson({ worktrees: [] })
  })

  // 初始状态为免配置本机矢量模式
  const initial = await worker.request('bots.getIconApiConfig', undefined)
  assert.equal(initial.ok, true)
  assert.equal(initial.config.mode, 'vector')
  assert.equal(initial.config.hasApiKey, false)
  assert.equal(initial.config.maskedApiKey, '')

  // 非法协议 Base URL 被拒绝
  const invalidUrl = await worker.request('bots.saveIconApiConfig', {
    mode: 'api',
    baseUrl: 'javascript:alert(1)',
    apiKey: secretKey,
    model: 'gpt-image-1'
  })
  assert.equal(invalidUrl.ok, false)
  assert.equal(JSON.stringify(invalidUrl).includes(secretKey), false)

  // 正常保存后进入 API 彩图模式，响应与后续查询均仅返回脱敏摘要
  const saved = await worker.request('bots.saveIconApiConfig', {
    mode: 'api',
    baseUrl: 'https://api.example.test/v1/',
    apiKey: secretKey,
    model: 'gpt-image-1'
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.config.mode, 'api')
  assert.equal(saved.config.baseUrl, 'https://api.example.test/v1')
  assert.equal(saved.config.hasApiKey, true)
  assert.equal(saved.config.maskedApiKey, maskApiKey(secretKey))
  assert.equal(JSON.stringify(saved).includes(secretKey), false)

  // 仅修改模型名不传 apiKey 时自动保留已有密钥且仍不回传明文
  const updatedModel = await worker.request('bots.saveIconApiConfig', {
    mode: 'api',
    model: 'imagen-3'
  })
  assert.equal(updatedModel.ok, true)
  assert.equal(updatedModel.config.mode, 'api')
  assert.equal(updatedModel.config.model, 'imagen-3')
  assert.equal(updatedModel.config.hasApiKey, true)
  assert.equal(JSON.stringify(updatedModel).includes(secretKey), false)

  const reread = await worker.request('bots.getIconApiConfig', undefined)
  assert.equal(reread.config.hasApiKey, true)
  assert.equal(reread.config.maskedApiKey, maskApiKey(secretKey))
  assert.equal(JSON.stringify(reread).includes(secretKey), false)

  // 切回免配置矢量模式
  const backToVector = await worker.request('bots.saveIconApiConfig', { mode: 'vector' })
  assert.equal(backToVector.ok, true)
  assert.equal(backToVector.config.mode, 'vector')

  await worker.deactivate()
})

test('routes group icon generation across real local AI CLI (no fake fallback), OpenAI Images API, Gemini API, and safe error redaction', async () => {
  const secretKey = 'sk-live-secret-token-445566'
  const fetchCalls: Array<{ url: string; body: string; auth: string | null }> = []
  const cliCalls: Array<{ prompt: string; timeoutMs: number }> = []
  let cliMode: 'svg' | 'fail-reason' | 'fail-null' = 'svg'
  let fetchMode: 'openai-b64' | 'openai-url' | 'gemini' | 'error' = 'openai-b64'
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => activateWithDeps(orca, {
      enablePolling: false,
      readLocalBotMeta: async () => ({ byId: new Map(), byName: new Map() }),
      readMascotAssets: async () => new Map(),
      readDbBotGroups: async () => [],
      runOrcaCli: async (args) => cliJson(args[1] === 'list' ? { bots: [] } : { worktrees: [] }),
      runLocalAiCli: async (prompt, timeoutMs) => {
        cliCalls.push({ prompt, timeoutMs })
        if (cliMode === 'fail-reason') {
          return { ok: false, reason: 'codex 调用超时（45秒）；D:\\secret\\path\\codex.cmd sk-secret-99999999' }
        }
        if (cliMode === 'fail-null') return null
        return {
          ok: true,
          cli: 'codex',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)"><script>bad()</script><rect width="64" height="64" rx="14" fill="#2563eb"/><circle cx="32" cy="32" r="14" fill="#fff"/></svg>'
        }
      },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const headers = new Headers(init?.headers)
        fetchCalls.push({ url, body: String(init?.body || ''), auth: headers.get('authorization') })
        if (fetchMode === 'error') {
          return new Response(JSON.stringify({ error: { message: `Invalid key ${secretKey}` } }), { status: 401 })
        }
        if (fetchMode === 'openai-b64') {
          return new Response(JSON.stringify({ data: [{ b64_json: tinyPngB64 }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
        }
        if (fetchMode === 'openai-url') {
          if (url.includes('/images/generations')) {
            return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.test/icon.png' }] }), {
              status: 200,
              headers: { 'content-type': 'application/json' }
            })
          }
          return new Response(Buffer.from(tinyPngB64, 'base64'), {
            status: 200,
            headers: { 'content-type': 'image/png' }
          })
        }
        return new Response(JSON.stringify({ predictions: [{ bytesBase64Encoded: tinyPngB64, mimeType: 'image/png' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }) as typeof fetch
    }),
    deactivate
  }, {
    host: mockHost({ results: { 'agents.list': { agents: [] }, 'statusBar.update': { ok: true } } })
  })

  // 1. 模式 B：无 Key 真实走本机 AI CLI，严格清洗危险 SVG，透传 seed 变体提示与 45000ms 超时，并返回真实来源标签
  const cliRes = await worker.request('bots.generateGroupIcon', { prompt: '蓝白研发徽章', groupName: '研发', style: 'vector', seed: 2 })
  assert.equal(cliRes.ok, true)
  assert.equal(cliRes.mode, 'vector')
  assert.equal(cliRes.engineSource, 'cli')
  assert.equal(cliRes.engineProvider, 'codex')
  assert.equal(cliRes.engineLabel, '由本机 Codex AI 实时创作')
  assert.equal(cliCalls.at(-1)?.timeoutMs, 45_000)
  assert.ok(cliCalls.at(-1)?.prompt.includes('Variation #3'))
  assert.ok(cliRes.dataUrl?.startsWith('data:image/svg+xml;base64,'))
  const cliSvg = Buffer.from(cliRes.dataUrl!.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  assert.equal(/<script|onload/i.test(cliSvg), false)

  // 2. 模式 B：所有本机 CLI 失败时严禁返回假模板冒充成功，必须如实返回 ok:false 与脱敏错误提示
  cliMode = 'fail-reason'
  const failRes = await worker.request('bots.generateGroupIcon', { prompt: '数据指标图表', groupName: '数据组', style: '3d', seed: 1 })
  assert.equal(failRes.ok, false)
  assert.equal(failRes.mode, 'vector')
  assert.equal(failRes.dataUrl, undefined)
  assert.ok(failRes.message?.includes('本机 AI 引擎调用失败'))
  assert.ok(failRes.message?.includes('请重试或配置生图 API Key'))
  assert.equal(failRes.message?.includes('D:\\secret'), false)
  assert.equal(failRes.message?.includes('sk-secret-99999999'), false)

  cliMode = 'fail-null'
  const failNullRes = await worker.request('bots.generateGroupIcon', { prompt: '数据指标图表', style: 'vector' })
  assert.equal(failNullRes.ok, false)
  assert.equal(failNullRes.dataUrl, undefined)
  assert.ok(failNullRes.message?.includes('本机 AI 引擎调用失败'))

  // 3. 模式 A：配置 OpenAI Images API 走彩图模式（b64_json）并标注真实模型来源
  await worker.request('bots.saveIconApiConfig', {
    mode: 'api',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: secretKey,
    model: 'gpt-image-1'
  })
  fetchMode = 'openai-b64'
  const apiB64Res = await worker.request('bots.generateGroupIcon', { prompt: '蓝色地球仪', style: '3d', seed: 1 })
  assert.equal(apiB64Res.ok, true)
  assert.equal(apiB64Res.mode, 'api')
  assert.equal(apiB64Res.engineSource, 'api')
  assert.equal(apiB64Res.engineProvider, 'gpt-image-1')
  assert.equal(apiB64Res.engineLabel, '由生图 API（gpt-image-1）实时生成')
  assert.equal(apiB64Res.dataUrl, `data:image/png;base64,${tinyPngB64}`)
  assert.equal(fetchCalls.at(-1)?.url, 'https://api.openai.com/v1/images/generations')
  assert.equal(fetchCalls.at(-1)?.auth, `Bearer ${secretKey}`)
  assert.ok(fetchCalls.at(-1)?.body.includes('Variation #2'))

  // 4. 模式 A：兼容 OpenAI Images URL 返回格式
  fetchMode = 'openai-url'
  const apiUrlRes = await worker.request('bots.generateGroupIcon', { prompt: '橙色火箭', style: 'cartoon' })
  assert.equal(apiUrlRes.ok, true)
  assert.equal(apiUrlRes.dataUrl, `data:image/png;base64,${tinyPngB64}`)

  // 5. 模式 A：兼容 Google Gemini Imagen 端点
  await worker.request('bots.saveIconApiConfig', {
    mode: 'api',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'imagen-3.0-generate-002'
  })
  fetchMode = 'gemini'
  const geminiRes = await worker.request('bots.generateGroupIcon', { prompt: '绿色护盾', style: 'pixel' })
  assert.equal(geminiRes.ok, true)
  assert.equal(geminiRes.dataUrl, `data:image/png;base64,${tinyPngB64}`)
  assert.ok(fetchCalls.at(-1)?.url.includes(':predict?key='))

  // 6. 模式 A：API 错误返回友好中文提示且绝不泄露 API Key
  fetchMode = 'error'
  const errRes = await worker.request('bots.generateGroupIcon', { prompt: '测试报错', style: 'vector' })
  assert.equal(errRes.ok, false)
  assert.equal(errRes.mode, 'api')
  assert.ok(errRes.message?.includes('鉴权失败'))
  assert.equal(JSON.stringify(errRes).includes(secretKey), false)

  // 7. bots.saveCustomGroups 自动清洗自定义 SVG 图标并保留安全自定义图
  const dirtySvgB64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="x()"><script>bad()</script><rect width="64" height="64" rx="14" fill="#10b981"/></svg>',
    'utf8'
  ).toString('base64')
  const savedCustom = await worker.request('bots.saveCustomGroups', {
    groups: [
      { id: 'cg-art', name: '设计组', icon: `data:image/svg+xml;base64,${dirtySvgB64}`, botIds: [] },
      { id: 'cg-preset', name: '研发组', icon: 'code', botIds: [] }
    ]
  })
  assert.equal(savedCustom.ok, true)
  const storedArt = savedCustom.snapshot.customGroups.find((g) => g.id === 'cg-art')
  assert.ok(storedArt?.icon.startsWith('data:image/svg+xml;base64,'))
  const storedDecoded = Buffer.from(storedArt!.icon.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  assert.equal(/<script|onload/i.test(storedDecoded), false)
  assert.equal(savedCustom.snapshot.customGroups.find((g) => g.id === 'cg-preset')?.icon, 'code')

  await worker.deactivate()
})
