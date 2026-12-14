import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'

interface CliContext {
  platform: string
  command?: string
  resourcesPath?: string
  workerEntry?: string
  execPath?: string
  path?: string
  localAppData?: string
  userProfile?: string
}

function* winCandidates(ctx: CliContext, command: string) {
  if (command) {
    if (win32.isAbsolute(command)) {
      if (command.toLowerCase().endsWith('.cmd')) {
        yield command.slice(0, -4) + '.exe'
      }
      yield command
    } else if (!command.includes('\\') && !command.includes('/')) {
      for (const dir of (ctx.path ?? '').split(';')) {
        const clean = dir.trim()
        if (clean && win32.isAbsolute(clean)) {
          yield win32.join(clean, command.toLowerCase().endsWith('.exe') ? command : `${command}.exe`)
        }
      }
    }
  }
  if (ctx.resourcesPath && win32.isAbsolute(ctx.resourcesPath)) {
    yield win32.join(ctx.resourcesPath, 'bin', 'orca.exe')
  }
  if (ctx.localAppData && win32.isAbsolute(ctx.localAppData)) {
    yield win32.join(ctx.localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
  }
  if (ctx.userProfile && win32.isAbsolute(ctx.userProfile)) {
    yield win32.join(ctx.userProfile, '.local', 'bin', 'orca.exe')
  }
  for (const dir of (ctx.path ?? '').split(';')) {
    const clean = dir.trim()
    if (clean && win32.isAbsolute(clean)) {
      yield win32.join(clean, 'orca.exe')
    }
  }
}

function* onPath(command: string, path: string | undefined) {
  // Do not let an empty or relative PATH entry select a file in the working directory.
  for (const dir of (path ?? '/usr/bin:/bin').split(':')) {
    if (posix.isAbsolute(dir)) yield posix.join(dir, command)
  }
}

function* macCandidates(ctx: CliContext, command: string) {
  if (posix.isAbsolute(command)) yield command
  else if (command && !command.includes('/')) yield* onPath(command, ctx.path)

  // The trusted worker is forked separately from agent shells. Normally Electron
  // exposes the outer app's Resources directory even in a nested Helper process.
  if (ctx.resourcesPath && posix.isAbsolute(ctx.resourcesPath)) {
    yield posix.join(ctx.resourcesPath, 'bin', 'orca')
  }
  const entry = ctx.workerEntry?.match(/^(\/.+\.app\/Contents\/Resources)\/app\.asar(?:\.unpacked)?\/out\/main\/plugin-host-entry\.js$/)
  if (entry) yield posix.join(entry[1], 'bin', 'orca')

  // Only accept the host executable's known bundle layouts. Never search parent
  // directories, guess the app name or pick another copy from Downloads.
  const exec = ctx.execPath
  if (exec && posix.isAbsolute(exec)) {
    for (const suffix of [
      '/Contents/MacOS/Orca',
      '/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper',
      '/Contents/Helpers/Orca Agents.app/Contents/MacOS/Orca Agents'
    ]) {
      if (exec.endsWith('.app' + suffix)) {
        yield posix.join(exec.slice(0, -suffix.length), 'Contents', 'Resources', 'bin', 'orca')
        break
      }
    }
  }
  yield* onPath('orca', ctx.path)
}

export async function resolveOrcaCli(ctx: CliContext = {
  platform: process.platform,
  command: process.env.ORCA_CLI_COMMAND,
  resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
  workerEntry: process.argv[1],
  execPath: process.execPath,
  path: process.env.PATH,
  localAppData: process.env.LOCALAPPDATA,
  userProfile: process.env.USERPROFILE
}): Promise<string> {
  const command = ctx.command?.trim() ?? ''
  if (ctx.platform === 'win32') {
    const seen = new Set<string>()
    for (const file of winCandidates(ctx, command)) {
      const key = file.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      try {
        if ((await stat(file)).isFile()) return file
      } catch {
        // 尝试下一个候选路径
      }
    }
    return command && !command.toLowerCase().endsWith('.cmd') ? command : 'orca.exe'
  }
  if (ctx.platform !== 'darwin') return command || 'orca'

  const seen = new Set<string>()
  for (const file of macCandidates(ctx, command)) {
    if (seen.has(file)) continue
    seen.add(file)
    try {
      if (!(await stat(file)).isFile()) continue
      await access(file, constants.X_OK)
      return file
    } catch {
      // A moved app or a stale shortcut must not hide a usable host CLI.
    }
  }
  throw Object.assign(new Error('Orca CLI unavailable'), { code: 'ENOENT' })
}

export function isCliUnavailable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'ENOEXEC' || code === 'EPERM'
}
