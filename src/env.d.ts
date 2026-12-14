// 轻量级本地类型声明，确保零外部 npm 依赖环境下可直接运行 `tsc --noEmit`。

declare namespace NodeJS {
  interface ErrnoException extends Error {
    code?: string
  }
  interface ProcessEnv {
    [key: string]: string | undefined
  }
  interface Process {
    platform: string
    env: ProcessEnv
    argv: string[]
    execPath: string
    resourcesPath?: string
  }
}

declare const process: NodeJS.Process

declare const Buffer: {
  byteLength(value: string | Uint8Array, encoding?: string): number
  from(value: string | Uint8Array, encoding?: string): Uint8Array & { toString(encoding?: string): string; subarray(start?: number, end?: number): Uint8Array & { toString(encoding?: string): string } }
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: Record<string, unknown>,
    callback?: (err: Error | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:fs' {
  export const constants: {
    F_OK: number
    R_OK: number
    W_OK: number
    X_OK: number
  }
}

declare module 'node:fs/promises' {
  export interface FileStats {
    size: number
    mtimeMs: number
    isFile(): boolean
    isDirectory(): boolean
  }
  export interface FileHandle {
    read(buffer: Uint8Array, offset: number, length: number, position: number | null): Promise<{ bytesRead: number; buffer: Uint8Array }>
    close(): Promise<void>
  }
  export function access(path: string, mode?: number): Promise<void>
  export function stat(path: string): Promise<FileStats>
  export function readdir(path: string): Promise<string[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readFile(path: string): Promise<Uint8Array & { byteLength: number; toString(encoding?: string): string; subarray(start?: number, end?: number): Uint8Array & { toString(encoding?: string): string } }>
  export function open(path: string, flags?: string): Promise<FileHandle>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function writeFile(path: string, data: string | Uint8Array, options?: string | Record<string, unknown>): Promise<void>
  export function chmod(path: string, mode: number): Promise<void>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:path' {
  export interface PlatformPath {
    join(...paths: string[]): string
    extname(path: string): string
    isAbsolute(path: string): boolean
    basename(path: string, suffix?: string): string
    dirname(path: string): string
  }
  export const posix: PlatformPath
  export const win32: PlatformPath
  export function join(...paths: string[]): string
  export function extname(path: string): string
  export function isAbsolute(path: string): boolean
  export function basename(path: string, suffix?: string): string
  export function dirname(path: string): string
}

declare module 'node:util' {
  export function promisify(fn: unknown): (...args: unknown[]) => Promise<{ stdout: string; stderr: string }>
}

declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(location: string, options?: { readOnly?: boolean; open?: boolean })
    prepare(sql: string): { all(...params: unknown[]): unknown[] }
    close(): void
  }
}
