// 分组图标双模式真 AI 引擎与严格 SVG 白名单安全清洗模块。
// 支持：
// 1. 严格 SVG 白名单清洗（剥离 script/foreignObject/image/on*/javascript:/外链，转 base64 Data URL）
// 2. 模式 A：OpenAI Images 兼容接口 / Gemini 图像生成接口（30s 超时保护 + 密钥脱敏）
// 3. 模式 B：本机 AI CLI 真实调用（codex / gemini / claude，45s 超时，Windows 自动解析 .exe 或 node.exe + npm JS 入口，严禁假模板冒充）

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'

export type GroupIconStyle = 'vector' | 'cartoon' | '3d' | 'pixel'
export type LocalAiCliName = 'codex' | 'gemini' | 'claude'

export interface StoredIconApiConfig {
  baseUrl: string
  apiKey: string
  model: string
  enabled: boolean
}

export interface IconApiConfigSummary {
  mode: 'api' | 'vector'
  baseUrl: string
  model: string
  hasApiKey: boolean
  maskedApiKey: string
}

export interface LocalAiCliResult {
  ok?: true
  cli: string
  svg: string
  elapsedMs?: number
}

export interface LocalAiCliFailure {
  ok: false
  reason: string
  attempts?: Array<{ cli: string; reason: string }>
}

export type LocalAiCliOutcome = LocalAiCliResult | LocalAiCliFailure | null

export type LocalAiCliRunner = (
  prompt: string,
  timeoutMs: number,
  signal?: AbortSignal
) => Promise<LocalAiCliOutcome>

export const DEFAULT_ICON_API_BASE_URL = 'https://api.openai.com/v1'
export const DEFAULT_ICON_API_MODEL = 'gpt-image-1'
export const MAX_CUSTOM_GROUP_ICON_BYTES = 32 * 1024
export const MAX_CUSTOM_GROUP_ICON_DATA_URL_CHARS = 48 * 1024
export const ICON_API_TIMEOUT_MS = 30_000
export const LOCAL_AI_CLI_TIMEOUT_MS = 45_000

export const PRESET_GROUP_ICON_IDS = new Set([
  'globe',
  'code',
  'layers',
  'users',
  'sparkles',
  'target',
  'terminal',
  'folder',
  'bolt',
  'shield',
  'palette',
  'database'
])

export const VALID_ICON_STYLES: readonly GroupIconStyle[] = ['vector', 'cartoon', '3d', 'pixel']

/** 允许保留的纯几何/渐变 SVG 白名单标签（严格排除 script/foreignObject/image/use/a/iframe/style 等）。 */
const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'g',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'title',
  'desc'
])

/** 必须连同标签体一起彻底剥离的危险容器标签。 */
const DANGEROUS_BLOCK_TAGS = [
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'style',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'handler',
  'audio',
  'video',
  'metadata',
  'image',
  'feimage',
  'use',
  'a',
  'link',
  'meta'
]

/** 允许保留的安全 SVG 属性白名单。 */
const ALLOWED_SVG_ATTRS = new Set([
  'xmlns',
  'viewbox',
  'width',
  'height',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'mask',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'dx',
  'dy',
  'points',
  'transform',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'preserveaspectratio'
])

/** 将标准属性名映射回大小写敏感的 SVG 规范名称。 */
const CANONICAL_SVG_ATTR_NAME: Record<string, string> = {
  viewbox: 'viewBox',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  preserveaspectratio: 'preserveAspectRatio'
}

/** 将标准标签名映射回 SVG 大小写规范名称。 */
const CANONICAL_SVG_TAG_NAME: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath'
}

/** 规范化图标风格枚举，无效值回退 vector。 */
export function normalizeIconStyle(raw: unknown): GroupIconStyle {
  if (typeof raw === 'string') {
    const val = raw.trim().toLowerCase()
    if (val === 'vector' || val === 'cartoon' || val === '3d' || val === 'pixel') {
      return val
    }
  }
  return 'vector'
}

/** 对 API Key 进行不可逆脱敏显示，绝不暴露完整密钥。 */
export function maskApiKey(apiKey: string): string {
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  if (!key) return ''
  if (key.length <= 8) return '****'
  const prefix = key.slice(0, Math.min(4, key.length - 4))
  const suffix = key.slice(-4)
  return `${prefix}****${suffix}`
}

/** 清理错误文案中可能意外回显的 API Key 或敏感凭据，防止密钥泄漏。 */
export function redactSecretText(text: string, secret?: string): string {
  let out = String(text || '')
  const trimmed = typeof secret === 'string' ? secret.trim() : ''
  if (trimmed && trimmed.length >= 4) {
    out = out.split(trimmed).join('***')
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
  out = out.replace(/([?&]key=)[^&\s]+/gi, '$1***')
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-***')
  out = out.replace(/\bAIza[A-Za-z0-9_-]{10,}\b/g, 'AIza***')
  return out
}

/** 脱敏本机 CLI 失败原因，剥离敏感路径与密钥信息，仅保留对用户有帮助的简明诊断。 */
export function sanitizeCliDiagnosticReason(raw: string): string {
  let out = redactSecretText(String(raw || ''))
  out = out.replace(/[A-Za-z]:\\[^\s'"`,;()]+/g, '[本地路径]')
  out = out.replace(/[A-Za-z]:\/[^\s'"`,;()]+/g, '[本地路径]')
  out = out.replace(/\/(?:Users|home|root|var|tmp|opt|usr|etc)\/[^\s'"`,;()]+/g, '[本地路径]')
  out = out.replace(/\s+/g, ' ').trim()
  if (out.length > 100) {
    out = `${out.slice(0, 97)}...`
  }
  return out || '未知执行异常'
}

/** 格式化本机 AI CLI 真实来源标签。 */
export function formatLocalCliEngineLabel(cli: string): string {
  const lower = String(cli || '').trim().toLowerCase()
  if (lower === 'codex') return '由本机 Codex AI 实时创作'
  if (lower === 'gemini') return '由本机 Gemini AI 实时创作'
  if (lower === 'claude') return '由本机 Claude AI 实时创作'
  return `由本机 ${cli || 'AI'} 实时创作`
}

/** 格式化生图 API 真实来源标签。 */
export function formatApiEngineLabel(model: string): string {
  const safeModel = String(model || DEFAULT_ICON_API_MODEL).trim() || DEFAULT_ICON_API_MODEL
  return `由生图 API（${safeModel}）实时生成`
}

/** 从持久化原始对象规范化 API 配置结构。 */
export function normalizeStoredIconApiConfig(raw: unknown): StoredIconApiConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const baseUrl =
    typeof obj.baseUrl === 'string' && obj.baseUrl.trim()
      ? obj.baseUrl.trim()
      : DEFAULT_ICON_API_BASE_URL
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim() : ''
  const model =
    typeof obj.model === 'string' && obj.model.trim()
      ? obj.model.trim()
      : DEFAULT_ICON_API_MODEL
  const enabled = Boolean(obj.enabled && apiKey)
  return { baseUrl, apiKey, model, enabled }
}

/** 生成下发给前端的脱敏配置摘要（绝不包含明文 apiKey）。 */
export function summarizeIconApiConfig(config: StoredIconApiConfig): IconApiConfigSummary {
  const hasApiKey = Boolean(config.apiKey && config.apiKey.trim().length > 0)
  return {
    mode: config.enabled && hasApiKey ? 'api' : 'vector',
    baseUrl: config.baseUrl || DEFAULT_ICON_API_BASE_URL,
    model: config.model || DEFAULT_ICON_API_MODEL,
    hasApiKey,
    maskedApiKey: hasApiKey ? maskApiKey(config.apiKey) : ''
  }
}

/** 校验生图接口 Base URL（仅允许 http / https）。 */
export function normalizeIconApiBaseUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return DEFAULT_ICON_API_BASE_URL
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** 解码基础 HTML 实体，便于检测混淆后的 javascript: 等攻击载荷。 */
function decodeBasicEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16) || 32))
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10) || 32))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
}

/** 检查单个 SVG 属性值是否安全（禁止 javascript:/外链/expression/url(http...)）。 */
function isSafeSvgAttrValue(attrLower: string, rawVal: string): boolean {
  const val = rawVal.trim()
  if (!val) return false
  if (attrLower === 'xmlns') {
    return val === 'http://www.w3.org/2000/svg'
  }
  const normalized = decodeBasicEntities(val).replace(/[\u0000-\u001f\s]+/g, '').toLowerCase()
  if (
    normalized.includes('javascript:') ||
    normalized.includes('vbscript:') ||
    normalized.includes('data:') ||
    normalized.includes('expression(') ||
    normalized.includes('http://') ||
    normalized.includes('https://') ||
    normalized.includes('//')
  ) {
    return false
  }
  // 仅允许 url(#localId) 引用本地渐变或遮罩
  const urlMatches = val.match(/url\s*\(([^)]*)\)/gi)
  if (urlMatches) {
    for (const m of urlMatches) {
      const inner = m.replace(/^url\s*\(\s*['"]?/, '').replace(/['"]?\s*\)$/, '').trim()
      if (!/^#[A-Za-z_][A-Za-z0-9_-]*$/.test(inner)) {
        return false
      }
    }
  }
  if (attrLower === 'id') {
    return /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(val)
  }
  if (attrLower === 'viewbox') {
    return /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?$/.test(val)
  }
  return true
}

/**
 * 严格白名单清洗 SVG 源码：
 * - 自动从文本/Markdown 代码块中提取 <svg>...</svg>
 * - 剥离 <script>、<foreignObject>、<image>、<use>、<iframe>、<style> 等全部高危标签
 * - 剥离所有 on* 事件属性、javascript: 协议、外链 URL、外部 href/xlink:href
 * - 仅允许纯几何与渐变白名单元素与属性
 */
export function sanitizeSvg(rawSvg: string): string | null {
  if (typeof rawSvg !== 'string') return null
  const trimmed = rawSvg.trim()
  if (!trimmed) return null

  const startIdx = trimmed.search(/<svg\b/i)
  const endIdx = trimmed.toLowerCase().lastIndexOf('</svg>')
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null

  let source = trimmed.slice(startIdx, endIdx + 6)

  // 清除 XML 声明、DOCTYPE、CDATA 与注释
  source = source.replace(/<\?[\s\S]*?\?>/g, '')
  source = source.replace(/<!DOCTYPE[\s\S]*?>/gi, '')
  source = source.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
  source = source.replace(/<!--[\s\S]*?-->/g, '')

  // 整块删除危险容器元素（重复迭代处理嵌套绕过）
  for (let pass = 0; pass < 3; pass += 1) {
    const before = source
    for (const tag of DANGEROUS_BLOCK_TAGS) {
      const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi')
      const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi')
      source = source.replace(pairRe, '').replace(selfRe, '')
    }
    if (source === before) break
  }

  // 逐个扫描标签并严格按白名单重建
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^<>]*?)(\/?)>/g
  const parts: string[] = []
  let sawRootSvg = false
  let hasVisualNode = false

  let match: RegExpExecArray | null
  while ((match = tagRe.exec(source)) !== null) {
    const isClosing = match[1] === '/'
    const rawTag = match[2]
    const tagLower = rawTag.toLowerCase()
    const rawAttrs = match[3] || ''
    const isSelfClosing = match[4] === '/'

    if (!ALLOWED_SVG_TAGS.has(tagLower)) {
      continue
    }

    const canonicalTag = CANONICAL_SVG_TAG_NAME[tagLower] || tagLower
    if (isClosing) {
      parts.push(`</${canonicalTag}>`)
      continue
    }

    if (tagLower === 'svg') {
      if (sawRootSvg) continue
      sawRootSvg = true
    } else if (
      tagLower === 'rect' ||
      tagLower === 'circle' ||
      tagLower === 'ellipse' ||
      tagLower === 'line' ||
      tagLower === 'polyline' ||
      tagLower === 'polygon' ||
      tagLower === 'path'
    ) {
      hasVisualNode = true
    }

    const cleanAttrs: string[] = []
    let hasXmlns = false
    let hasViewBox = false
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
    let attrMatch: RegExpExecArray | null
    while ((attrMatch = attrRe.exec(rawAttrs)) !== null) {
      const attrNameRaw = attrMatch[1]
      const attrLower = attrNameRaw.toLowerCase()
      const attrValue = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ''

      // 显式拒绝所有事件处理器与外部链接属性
      if (attrLower.startsWith('on') || attrLower === 'href' || attrLower === 'xlink:href' || attrLower === 'style') {
        continue
      }
      if (!ALLOWED_SVG_ATTRS.has(attrLower)) {
        continue
      }
      if (!isSafeSvgAttrValue(attrLower, attrValue)) {
        continue
      }
      if (attrLower === 'xmlns') hasXmlns = true
      if (attrLower === 'viewbox') hasViewBox = true

      const canonicalAttr = CANONICAL_SVG_ATTR_NAME[attrLower] || attrLower
      const escapedVal = attrValue
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      cleanAttrs.push(`${canonicalAttr}="${escapedVal}"`)
    }

    if (tagLower === 'svg') {
      if (!hasXmlns) cleanAttrs.unshift('xmlns="http://www.w3.org/2000/svg"')
      if (!hasViewBox) cleanAttrs.push('viewBox="0 0 64 64"')
    }

    const attrSegment = cleanAttrs.length > 0 ? ` ${cleanAttrs.join(' ')}` : ''
    parts.push(`<${canonicalTag}${attrSegment}${isSelfClosing ? '/>' : '>'}`)
  }

  if (!sawRootSvg || !hasVisualNode) return null

  const cleaned = parts.join('')
  if (!cleaned.startsWith('<svg') || !cleaned.endsWith('</svg>')) return null

  // 最终安全复验：确保不存在任何残余脚本或危险协议
  const withoutXmlns = cleaned.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
  if (/<script\b|<foreignobject\b|<image\b|<iframe\b|\bon[a-z]+\s*=|javascript:|vbscript:|https?:\/\//i.test(withoutXmlns)) {
    return null
  }
  if (Buffer.byteLength(cleaned, 'utf8') > MAX_CUSTOM_GROUP_ICON_BYTES) {
    return null
  }
  return cleaned
}

/** 将原始 SVG 经白名单清洗后转为安全 data:image/svg+xml;base64,... 字符串。 */
export function svgToSafeDataUrl(rawSvg: string): string | null {
  const cleaned = sanitizeSvg(rawSvg)
  if (!cleaned) return null
  const b64 = Buffer.from(cleaned, 'utf8').toString('base64')
  const dataUrl = `data:image/svg+xml;base64,${b64}`
  if (dataUrl.length > MAX_CUSTOM_GROUP_ICON_DATA_URL_CHARS) return null
  return dataUrl
}

/**
 * 校验并清洗自定义分组图标 Data URL（支持 png / webp / jpeg / svg+xml）。
 * 对 SVG Data URL 会解码并强制执行白名单清洗后重编码；超限或非法格式返回 null。
 */
export function sanitizeCustomIconDataUrl(rawDataUrl: string): string | null {
  if (typeof rawDataUrl !== 'string') return null
  const trimmed = rawDataUrl.trim()
  if (!trimmed || trimmed.length > MAX_CUSTOM_GROUP_ICON_DATA_URL_CHARS) return null

  const match = trimmed.match(/^data:(image\/(?:png|webp|jpeg|svg\+xml));base64,([A-Za-z0-9+/=]+)$/)
  if (!match) return null
  const mime = match[1]
  const payload = match[2]

  let buf: Buffer
  try {
    buf = Buffer.from(payload, 'base64')
  } catch {
    return null
  }
  if (buf.byteLength === 0 || buf.byteLength > MAX_CUSTOM_GROUP_ICON_BYTES) return null

  if (mime === 'image/svg+xml') {
    const svgText = buf.toString('utf8')
    return svgToSafeDataUrl(svgText)
  }
  return `data:${mime};base64,${buf.toString('base64')}`
}

/** 规范化保存入库的自定义分组图标值（向下兼容 12 款预设键与既有短字符串，自定义图强制安全校验）。 */
export function sanitizeCustomGroupIconForStorage(rawIcon: unknown): string {
  if (typeof rawIcon !== 'string') return 'layers'
  const trimmed = rawIcon.trim()
  if (!trimmed) return 'layers'
  if (PRESET_GROUP_ICON_IDS.has(trimmed)) return trimmed
  if (trimmed === 'wrench') return 'terminal'
  if (trimmed.startsWith('data:')) {
    return sanitizeCustomIconDataUrl(trimmed) ?? 'layers'
  }
  // 兼容旧数据中的短字符（如 Emoji），限制长度防止异常膨胀
  if (trimmed.length <= 16) return trimmed
  return 'layers'
}

// =====================================================================
// 模式 B：本机 AI CLI 真实解析与调用（codex / gemini / claude，45s 超时）
// Windows 严禁直接 execFile('.cmd')，统一解析为真实 .exe 或 node.exe + npm JS 入口
// =====================================================================

const STYLE_PROMPT_DESC: Record<GroupIconStyle, string> = {
  vector: 'minimalist modern flat vector app icon, clean rich gradient background, crisp iconic geometric centerpiece',
  cartoon: 'charming flat cartoon sticker badge icon, soft pastel rounded background, clean expressive outlines, adorable lively silhouette',
  '3d': 'soft 3D glossy glassmorphic app icon, layered directional lighting gradients, depth shading and crisp specular highlights',
  pixel: 'crisp retro 8-bit pixel art badge icon built from aligned square pixel blocks on a vibrant gradient rounded square'
}

const VARIATION_DIRECTIONS: readonly string[] = [
  'balanced front-facing centerpiece with vivid layered gradient depth',
  'dynamic angled composition with bold contrasting accent colors and fresh silhouette',
  'playful asymmetric framing with rich dual-tone shading and luminous highlight details',
  'clean emblem medallion composition with distinct secondary palette and refined geometric accents',
  'high-contrast modern badge composition with layered backdrop shapes and expressive proportions'
]

export function buildLocalCliSvgPrompt(
  prompt: string,
  style: GroupIconStyle,
  groupName?: string,
  seed = 0
): string {
  const safeSeed = Number.isFinite(seed) ? Math.max(0, Math.floor(seed)) : 0
  const variationNum = safeSeed + 1
  const direction = VARIATION_DIRECTIONS[safeSeed % VARIATION_DIRECTIONS.length]
  const subject = [prompt.trim(), groupName?.trim() ? `group "${groupName.trim()}"` : ''].filter(Boolean).join(', ')
  const variationLine =
    variationNum > 1
      ? `Variation #${variationNum}: use a fresh composition, distinct silhouette and color palette from previous attempts (${direction}).`
      : `Variation #1: ${direction}.`

  return [
    `Design a clean, colorful square app group icon for: ${subject}.`,
    `Style: ${STYLE_PROMPT_DESC[style]}.`,
    variationLine,
    'Output ONLY a single self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">...</svg> with no markdown fences, no prose, and no explanation.',
    'Keep the SVG concise (around 12-22 clean shapes and 1-3 gradients) so it stays crisp and recognizable at both 64x64 and 26x26 pixels and responds fast, framed in a rounded square (rx="14" or rx="15").',
    'Use ONLY pure SVG geometry (<rect>, <circle>, <ellipse>, <line>, <polyline>, <polygon>, <path>, <g>) and <defs> with <linearGradient>/<radialGradient>/<clipPath>.',
    'Strictly forbidden: <script>, <foreignObject>, <image>, <text>, <filter>, <style>, <use>, external URLs, or on* event attributes.'
  ].join(' ')
}

export interface CliResolveContext {
  platform?: NodeJS.Platform | string
  pathEnv?: string
  execPath?: string
  isElectron?: boolean
  appData?: string
  userProfile?: string
  programFiles?: string
  nvmSymlink?: string
  shimDir?: string
  statFile?: (filePath: string) => Promise<{ isFile(): boolean }>
  readTextFile?: (filePath: string) => Promise<string>
}

export interface ResolvedCliExecutable {
  ok: true
  cli: LocalAiCliName
  command: string
  prefixArgs: string[]
  resolvedType: 'exe' | 'node-script' | 'posix-bin'
  shimPath?: string
}

export interface UnresolvedCliExecutable {
  ok: false
  cli: LocalAiCliName
  reason: string
}

export type CliResolutionResult = ResolvedCliExecutable | UnresolvedCliExecutable

const KNOWN_NPM_JS_ENTRIES: Record<LocalAiCliName, readonly string[]> = {
  codex: ['node_modules/@openai/codex/bin/codex.js'],
  gemini: [
    'node_modules/@google/gemini-cli/dist/index.js',
    'node_modules/@google/gemini-cli/bundle/gemini.js'
  ],
  claude: ['node_modules/@anthropic-ai/claude-code/cli.js']
}

function defaultStatFile(filePath: string): Promise<{ isFile(): boolean }> {
  return stat(filePath)
}

function defaultReadTextFile(filePath: string): Promise<string> {
  return readFile(filePath, 'utf8')
}

async function isExistingFile(
  filePath: string,
  statFile: (p: string) => Promise<{ isFile(): boolean }>
): Promise<boolean> {
  try {
    const info = await statFile(filePath)
    return Boolean(info && info.isFile())
  } catch {
    return false
  }
}

function splitPathDirs(pathEnv: string, isWin: boolean): string[] {
  const sep = isWin ? ';' : ':'
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of String(pathEnv || '').split(sep)) {
    const cleaned = raw.trim().replace(/^"(.*)"$/, '$1').trim()
    if (!cleaned) continue
    const isAbs = isWin ? win32.isAbsolute(cleaned) : posix.isAbsolute(cleaned)
    if (!isAbs) continue
    const key = isWin ? cleaned.toLowerCase() : cleaned
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}

/**
 * 定位可用于执行 JS CLI 的真实 node 可执行文件。
 * 关键避坑：若当前进程为 Electron（例如 Orca plugin host），绝不误用 Electron 主程序充当 node！
 */
export async function resolveNodeExecutable(ctx: CliResolveContext = {}): Promise<string | null> {
  const platform = ctx.platform ?? process.platform
  const isWin = platform === 'win32'
  const statFile = ctx.statFile ?? defaultStatFile
  const execPath = ctx.execPath ?? process.execPath
  const isElectron =
    ctx.isElectron ??
    Boolean((process.versions as Record<string, string | undefined>)?.electron)
  const pathEnv = ctx.pathEnv ?? process.env.PATH ?? process.env.Path ?? ''

  const candidates: string[] = []
  const pushUnique = (p: string | undefined | null) => {
    if (!p || !p.trim()) return
    candidates.push(p.trim())
  }

  if (isWin) {
    if (ctx.shimDir && win32.isAbsolute(ctx.shimDir)) {
      pushUnique(win32.join(ctx.shimDir, 'node.exe'))
    }
    for (const dir of splitPathDirs(pathEnv, true)) {
      pushUnique(win32.join(dir, 'node.exe'))
    }
    const execBase = win32.basename(execPath || '').toLowerCase()
    if (!isElectron && execPath && win32.isAbsolute(execPath) && execBase === 'node.exe') {
      pushUnique(execPath)
    }
    const nvmSymlink = ctx.nvmSymlink ?? process.env.NVM_SYMLINK
    if (nvmSymlink && win32.isAbsolute(nvmSymlink)) {
      pushUnique(win32.join(nvmSymlink, 'node.exe'))
    }
    const programFiles = ctx.programFiles ?? process.env.ProgramFiles
    if (programFiles && win32.isAbsolute(programFiles)) {
      pushUnique(win32.join(programFiles, 'nodejs', 'node.exe'))
    }
  } else {
    if (ctx.shimDir && posix.isAbsolute(ctx.shimDir)) {
      pushUnique(posix.join(ctx.shimDir, 'node'))
    }
    for (const dir of splitPathDirs(pathEnv, false)) {
      pushUnique(posix.join(dir, 'node'))
    }
    const execBase = posix.basename(execPath || '')
    if (!isElectron && execPath && posix.isAbsolute(execPath) && execBase === 'node') {
      pushUnique(execPath)
    }
    pushUnique('/usr/local/bin/node')
    pushUnique('/opt/homebrew/bin/node')
    pushUnique('/usr/bin/node')
  }

  const seen = new Set<string>()
  for (const candidate of candidates) {
    const key = isWin ? candidate.toLowerCase() : candidate
    if (seen.has(key)) continue
    seen.add(key)
    if (await isExistingFile(candidate, statFile)) {
      return candidate
    }
  }
  return null
}

/**
 * 从 Windows npm 生成的 .cmd / .ps1 shim 脚本中提取其指向的真实 JS 入口路径。
 */
export function extractJsEntryFromShimContent(content: string, shimDir: string): string[] {
  const results: string[] = []
  const seen = new Set<string>()
  const addPath = (rawPath: string) => {
    const cleaned = rawPath.trim().replace(/^["']|["']$/g, '')
    if (!cleaned || !/\.(?:m|c)?js$/i.test(cleaned)) return
    let resolved = cleaned
    if (/^(?:%dp0%|%~dp0|\$basedir|\$\{basedir\})/i.test(resolved)) {
      const rel = resolved
        .replace(/^(?:%dp0%|%~dp0|\$basedir|\$\{basedir\})/i, '')
        .replace(/^[/\\]+/, '')
        .replace(/\//g, '\\')
      resolved = win32.resolve(shimDir, rel)
    } else if (!win32.isAbsolute(resolved)) {
      resolved = win32.resolve(shimDir, resolved.replace(/\//g, '\\'))
    } else {
      resolved = win32.normalize(resolved.replace(/\//g, '\\'))
    }
    const key = resolved.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      results.push(resolved)
    }
  }

  // 1. 匹配带双引号/单引号的路径（覆盖 "%dp0%\node_modules\@openai\codex\bin\codex.js" 与 "$basedir/..."）
  const quotedRe = /["']([^"'\r\n]+?\.(?:m|c)?js)["']/gi
  let match: RegExpExecArray | null
  while ((match = quotedRe.exec(content)) !== null) {
    addPath(match[1])
  }

  // 2. 匹配未加引号的 %dp0%\...js / %~dp0...js / $basedir/...js
  const unquotedRe = /((?:%dp0%|%~dp0|\$basedir|\$\{basedir\})[^\s"'`]+?\.(?:m|c)?js)/gi
  while ((match = unquotedRe.exec(content)) !== null) {
    addPath(match[1])
  }

  return results
}

/**
 * 解析本机 AI CLI 可执行入口：
 * - Windows：优先 .exe；若为 .cmd / .ps1，则解析其指向的 JS 入口并用真实 node.exe 直接拉起，严禁对 .cmd 调 execFile！
 * - macOS / Linux：扫描 PATH 及常见 bin 目录定位可执行二进制。
 */
export async function resolveLocalAiCliExecutable(
  cliName: LocalAiCliName,
  ctx: CliResolveContext = {}
): Promise<CliResolutionResult> {
  const platform = ctx.platform ?? process.platform
  const isWin = platform === 'win32'
  const statFile = ctx.statFile ?? defaultStatFile
  const readTextFile = ctx.readTextFile ?? defaultReadTextFile
  const pathEnv = ctx.pathEnv ?? process.env.PATH ?? process.env.Path ?? ''

  if (!isWin) {
    const dirs = splitPathDirs(pathEnv, false)
    const extraDirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
    const userHome = ctx.userProfile ?? process.env.HOME
    if (userHome && posix.isAbsolute(userHome)) {
      extraDirs.push(posix.join(userHome, '.local', 'bin'))
    }
    for (const d of extraDirs) {
      if (!dirs.includes(d)) dirs.push(d)
    }
    for (const dir of dirs) {
      const candidate = posix.join(dir, cliName)
      if (await isExistingFile(candidate, statFile)) {
        return {
          ok: true,
          cli: cliName,
          command: candidate,
          prefixArgs: [],
          resolvedType: 'posix-bin'
        }
      }
    }
    return { ok: false, cli: cliName, reason: `未安装 ${cliName} CLI` }
  }

  // Windows：收集 PATH 与常见 npm global 目录
  const dirs = splitPathDirs(pathEnv, true)
  const dirSeen = new Set(dirs.map((d) => d.toLowerCase()))
  const addDir = (d: string | undefined | null) => {
    if (!d || !win32.isAbsolute(d)) return
    const key = d.toLowerCase()
    if (!dirSeen.has(key)) {
      dirSeen.add(key)
      dirs.push(d)
    }
  }

  const appData = ctx.appData ?? process.env.APPDATA
  if (appData && win32.isAbsolute(appData)) {
    addDir(win32.join(appData, 'npm'))
  }
  const userProfile = ctx.userProfile ?? process.env.USERPROFILE
  if (userProfile && win32.isAbsolute(userProfile)) {
    addDir(win32.join(userProfile, '.local', 'bin'))
    addDir(win32.join(userProfile, '.claude', 'local'))
  }
  const probedNode = await resolveNodeExecutable(ctx)
  if (probedNode) {
    const nodeDir = win32.dirname(probedNode)
    addDir(nodeDir)
    addDir(win32.join(nodeDir, 'node_global'))
  }

  let shimFailureReason = ''

  for (const dir of dirs) {
    // 1. 最高优先级：真实 .exe 可执行文件
    const exePath = win32.join(dir, `${cliName}.exe`)
    if (await isExistingFile(exePath, statFile)) {
      return {
        ok: true,
        cli: cliName,
        command: exePath,
        prefixArgs: [],
        resolvedType: 'exe'
      }
    }

    // 2. 检查 .cmd / .ps1 shim，解析其对应的 npm JS 入口并配对真实 node.exe（绝不直接执行 .cmd/.ps1）
    const shimCandidates = [
      win32.join(dir, `${cliName}.cmd`),
      win32.join(dir, `${cliName}.ps1`)
    ]
    let matchedShimPath: string | undefined
    const jsCandidates: string[] = []
    const jsSeen = new Set<string>()
    const addJs = (p: string) => {
      const k = p.toLowerCase()
      if (!jsSeen.has(k)) {
        jsSeen.add(k)
        jsCandidates.push(p)
      }
    }

    for (const shimPath of shimCandidates) {
      if (!(await isExistingFile(shimPath, statFile))) continue
      if (!matchedShimPath) matchedShimPath = shimPath
      try {
        const content = await readTextFile(shimPath)
        for (const extracted of extractJsEntryFromShimContent(content, dir)) {
          addJs(extracted)
        }
      } catch {
        // 读取 shim 失败时继续尝试已知 npm 入口
      }
    }

    if (matchedShimPath) {
      for (const relEntry of KNOWN_NPM_JS_ENTRIES[cliName]) {
        addJs(win32.resolve(dir, relEntry.replace(/\//g, '\\')))
      }
      let foundJsEntry: string | null = null
      for (const jsPath of jsCandidates) {
        if (await isExistingFile(jsPath, statFile)) {
          foundJsEntry = jsPath
          break
        }
      }
      if (!foundJsEntry) {
        shimFailureReason = `${cliName} 脚本入口未指向有效 JS 文件`
        continue
      }
      const nodeExe = (await resolveNodeExecutable({ ...ctx, shimDir: dir })) ?? probedNode
      if (!nodeExe) {
        shimFailureReason = `已发现 ${cliName} 但未找到可用的 node.exe`
        continue
      }
      return {
        ok: true,
        cli: cliName,
        command: nodeExe,
        prefixArgs: [foundJsEntry],
        resolvedType: 'node-script',
        shimPath: matchedShimPath
      }
    }
  }

  return {
    ok: false,
    cli: cliName,
    reason: shimFailureReason || `未安装 ${cliName} CLI`
  }
}

/** 构造不同本机 AI CLI 的静默调用参数（Codex 显式启用 ephemeral + low reasoning + -o 落盘输出）。 */
export function buildLocalAiCliInvocationArgs(
  cliName: LocalAiCliName,
  prompt: string,
  outputFilePath?: string
): string[] {
  if (cliName === 'codex') {
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--dangerously-bypass-approvals-and-sandbox',
      '-c',
      'model_reasoning_effort=low'
    ]
    if (outputFilePath) {
      args.push('-o', outputFilePath)
    }
    args.push(prompt)
    return args
  }
  return ['-p', prompt]
}

function classifyExecFailure(err: unknown, cliName: string, timeoutMs: number): string {
  const e = err as NodeJS.ErrnoException & {
    killed?: boolean
    signal?: string
    stderr?: string
    stdout?: string
    code?: string | number
  }
  if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
    return '已取消生成'
  }
  if (e?.killed || e?.code === 'ETIMEDOUT' || /timed?\s*out/i.test(String(e?.message || ''))) {
    const secs = Math.max(1, Math.round(timeoutMs / 1000))
    return `${cliName} 调用超时（${secs}秒）`
  }
  if (e?.code === 'ENOENT') {
    return `未找到 ${cliName} 可执行文件`
  }
  if (e?.code === 'EINVAL') {
    return `${cliName} 启动参数不被当前系统接受`
  }
  if (typeof e?.code === 'number' && e.code !== 0) {
    const stderrHint = typeof e.stderr === 'string' ? e.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || '' : ''
    if (stderrHint) {
      return sanitizeCliDiagnosticReason(`${cliName} 退出码 ${e.code}：${stderrHint}`)
    }
    return `${cliName} 执行异常（退出码 ${e.code}）`
  }
  return sanitizeCliDiagnosticReason(e?.message || `${cliName} 调用失败`)
}

/**
 * 使用 stdio: ['ignore', 'pipe', 'pipe'] 无窗口执行子进程：
 * 关键避坑：关闭/忽略 stdin，避免 codex / gemini / claude 在非 TTY 管道下
 * 卡在 "Reading additional input from stdin..." 直至超时！
 */
function runCommandNoStdin(
  command: string,
  args: string[],
  options: {
    cwd?: string
    timeoutMs: number
    maxBuffer: number
    env: NodeJS.ProcessEnv
    signal?: AbortSignal
  }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError', code: 'ABORT_ERR' }))
      return
    }

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let stdoutLen = 0
    let stderrLen = 0
    let settled = false
    let timedOut = false
    let aborted = false

    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    const finishResolve = (stdout: string, stderr: string) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({ stdout, stderr })
    }

    const killChild = () => {
      try {
        child.kill()
      } catch {
        // 忽略已退出进程
      }
    }

    const onAbort = () => {
      aborted = true
      killChild()
      finishReject(Object.assign(new Error('Aborted'), { name: 'AbortError', code: 'ABORT_ERR' }))
    }

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true })
    }

    const timer = setTimeout(() => {
      timedOut = true
      killChild()
      finishReject(Object.assign(new Error('Process timed out'), { code: 'ETIMEDOUT', killed: true }))
    }, Math.max(1000, options.timeoutMs))
    const timerWithUnref = timer as unknown as { unref?: () => void }
    if (typeof timerWithUnref?.unref === 'function') {
      timerWithUnref.unref()
    }

    const cleanup = () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutLen < options.maxBuffer) {
        const remain = options.maxBuffer - stdoutLen
        stdoutChunks.push(chunk.length > remain ? chunk.subarray(0, remain) : chunk)
        stdoutLen += Math.min(chunk.length, remain)
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrLen < options.maxBuffer) {
        const remain = options.maxBuffer - stderrLen
        stderrChunks.push(chunk.length > remain ? chunk.subarray(0, remain) : chunk)
        stderrLen += Math.min(chunk.length, remain)
      }
    })

    child.on('error', (err) => {
      finishReject(err)
    })

    child.on('close', (code, sig) => {
      if (settled) return
      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      if (aborted) {
        finishReject(Object.assign(new Error('Aborted'), { name: 'AbortError', code: 'ABORT_ERR', stdout, stderr }))
        return
      }
      if (timedOut) {
        finishReject(Object.assign(new Error('Process timed out'), { code: 'ETIMEDOUT', killed: true, stdout, stderr }))
        return
      }
      if (code === 0) {
        finishResolve(stdout, stderr)
        return
      }
      finishReject(
        Object.assign(new Error(`Command exited with code ${code ?? sig ?? 'unknown'}`), {
          code: code ?? sig ?? 1,
          stdout,
          stderr
        })
      )
    })
  })
}

/**
 * 默认本机 AI CLI 真实调用器：
 * - 按顺序解析可用 codex / gemini / claude（Windows 自动解析为 .exe 或 node.exe + .js，严禁执行 .cmd）；
 * - 强制关闭子进程 stdin（stdio: ['ignore', 'pipe', 'pipe']），防止非 TTY 环境下挂死等待 stdin；
 * - 默认超时 45000ms，windowsHide: true；
 * - Codex 使用 --ephemeral --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -c model_reasoning_effort=low -o <tmpFile>；
 * - 全部失败时返回包含脱敏原因的 { ok: false, reason, attempts }，绝不静默伪造成功！
 */
export async function defaultRunLocalAiCli(
  prompt: string,
  timeoutMs = LOCAL_AI_CLI_TIMEOUT_MS,
  signal?: AbortSignal,
  resolveCtx?: CliResolveContext
): Promise<LocalAiCliOutcome> {
  const candidates: readonly LocalAiCliName[] = ['codex', 'gemini', 'claude']
  const effectiveTimeout = Math.max(2000, Number.isFinite(timeoutMs) ? Math.floor(timeoutMs) : LOCAL_AI_CLI_TIMEOUT_MS)
  const deadline = Date.now() + effectiveTimeout
  const attempts: Array<{ cli: string; reason: string }> = []

  for (const cliName of candidates) {
    if (signal?.aborted) {
      return { ok: false, reason: '已取消生成', attempts }
    }
    const resolved = await resolveLocalAiCliExecutable(cliName, resolveCtx)
    if (!resolved.ok) {
      attempts.push({ cli: cliName, reason: resolved.reason })
      continue
    }

    const remaining = deadline - Date.now()
    if (remaining < 1500) {
      attempts.push({ cli: cliName, reason: '剩余超时时间不足' })
      break
    }

    const tmpOutFile =
      cliName === 'codex'
        ? (process.platform === 'win32' ? win32 : posix).join(
            tmpdir(),
            `orca-bot-icon-${Date.now()}-${randomBytes(6).toString('hex')}.svg.txt`
          )
        : undefined
    const cliArgs = buildLocalAiCliInvocationArgs(cliName, prompt, tmpOutFile)
    const fullArgs = [...resolved.prefixArgs, ...cliArgs]
    const startedAt = Date.now()

    try {
      const { stdout } = await runCommandNoStdin(resolved.command, fullArgs, {
        cwd: tmpdir(),
        timeoutMs: remaining,
        maxBuffer: 2 * 1024 * 1024,
        env: process.env,
        signal
      })

      let rawOutput = ''
      if (tmpOutFile) {
        try {
          rawOutput = await readFile(tmpOutFile, 'utf8')
        } catch {
          rawOutput = ''
        }
      }
      const cleaned = sanitizeSvg(rawOutput) ?? sanitizeSvg(stdout)
      if (cleaned) {
        return {
          ok: true,
          cli: cliName,
          svg: cleaned,
          elapsedMs: Date.now() - startedAt
        }
      }
      attempts.push({ cli: cliName, reason: `${cliName} 未返回合法 SVG 图形` })
    } catch (err) {
      const reason = classifyExecFailure(err, cliName, remaining)
      attempts.push({ cli: cliName, reason })
      if (signal?.aborted) {
        return { ok: false, reason: '已取消生成', attempts }
      }
    } finally {
      if (tmpOutFile) {
        await unlink(tmpOutFile).catch(() => {})
      }
    }
  }

  const installedAttempts = attempts.filter((a) => !a.reason.startsWith('未安装 '))
  const summary =
    installedAttempts.length > 0
      ? installedAttempts.map((a) => a.reason).join('；')
      : '本机未检测到可用的 codex / gemini / claude CLI'

  return {
    ok: false,
    reason: sanitizeCliDiagnosticReason(summary),
    attempts
  }
}

// =====================================================================
// 模式 A：API 彩图生图引擎（OpenAI Images 兼容 + Gemini 智能适配）
// =====================================================================

function buildApiImagePrompt(prompt: string, style: GroupIconStyle, groupName?: string, seed = 0): string {
  const base = prompt.trim() || groupName?.trim() || 'team workspace'
  const safeSeed = Number.isFinite(seed) ? Math.max(0, Math.floor(seed)) : 0
  const variationNum = safeSeed + 1
  const variationNote =
    variationNum > 1
      ? ` Variation #${variationNum}: use a fresh composition, distinct silhouette and color palette from previous attempts.`
      : ''
  return `App group icon badge for "${base}", ${STYLE_PROMPT_DESC[style]}, centered single emblem, clean rounded square composition, high contrast, clearly recognizable at 22x22 pixels, no text, no watermark.${variationNote}`
}

function isGoogleGeminiEndpoint(baseUrl: string, model: string): boolean {
  const lowerUrl = baseUrl.toLowerCase()
  const lowerModel = model.toLowerCase()
  if (lowerUrl.includes('generativelanguage.googleapis.com')) return true
  if (lowerUrl.includes('googleapis.com') && (lowerModel.startsWith('imagen') || lowerModel.startsWith('gemini'))) {
    return true
  }
  return false
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController()
  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

function parseErrorStatusMessage(status: number, bodyText: string, apiKey: string): string {
  let detail = ''
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string }; message?: string }
    detail = parsed?.error?.message || parsed?.message || ''
  } catch {
    detail = bodyText.slice(0, 140)
  }
  const safeDetail = redactSecretText(detail, apiKey).trim()
  if (status === 401 || status === 403) {
    return '生图 API 鉴权失败，请检查 API Key 是否有效或权限是否完整。'
  }
  if (status === 429) {
    return '生图 API 请求过于频繁或额度不足，请稍后重试。'
  }
  if (status === 404) {
    return '生图 API 地址或模型名不存在，请核对 Base URL 与模型配置。'
  }
  return safeDetail
    ? `生图 API 返回错误（HTTP ${status}）：${safeDetail.slice(0, 120)}`
    : `生图 API 请求失败（HTTP ${status}），请检查接口配置后重试。`
}

export async function generateIconViaApi(params: {
  config: StoredIconApiConfig
  prompt: string
  groupName?: string
  style: GroupIconStyle
  seed?: number
  fetchImpl?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<{ ok: true; dataUrl: string; model: string } | { ok: false; message: string }> {
  const { config, prompt, groupName, style, seed, signal } = params
  const fetchImpl = params.fetchImpl ?? globalThis.fetch
  const timeoutMs = params.timeoutMs ?? ICON_API_TIMEOUT_MS

  if (typeof fetchImpl !== 'function') {
    return { ok: false, message: '当前运行环境不支持 HTTP 网络请求，请切回本机 AI 矢量模式。' }
  }

  const baseUrl = normalizeIconApiBaseUrl(config.baseUrl)
  if (!baseUrl) {
    return { ok: false, message: 'API Base URL 格式无效，请填写以 http:// 或 https:// 开头的完整地址。' }
  }
  const apiKey = config.apiKey.trim()
  if (!apiKey) {
    return { ok: false, message: '尚未配置生图 API Key，请先保存密钥或切回本机 AI 矢量模式。' }
  }
  const model = (config.model || DEFAULT_ICON_API_MODEL).trim()
  const fullPrompt = buildApiImagePrompt(prompt, style, groupName, seed)
  const startedAt = Date.now()

  try {
    // 分支 1：Google Gemini / Imagen 原生端点
    if (isGoogleGeminiEndpoint(baseUrl, model)) {
      const normalizedBase = baseUrl.endsWith('/v1beta') || baseUrl.endsWith('/v1')
        ? baseUrl
        : `${baseUrl}/v1beta`
      const isImagen = /^imagen/i.test(model)
      const endpoint = isImagen
        ? `${normalizedBase}/models/${encodeURIComponent(model)}:predict?key=${encodeURIComponent(apiKey)}`
        : `${normalizedBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`

      const payload = isImagen
        ? {
            instances: [{ prompt: fullPrompt }],
            parameters: { sampleCount: 1, aspectRatio: '1:1' }
          }
        : {
            contents: [{ parts: [{ text: fullPrompt }] }],
            generationConfig: { responseModalities: ['IMAGE'] }
          }

      const resp = await fetchWithTimeout(
        fetchImpl,
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        },
        timeoutMs,
        signal
      )

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '')
        return { ok: false, message: parseErrorStatusMessage(resp.status, errText, apiKey) }
      }

      const json = (await resp.json()) as Record<string, unknown>
      if (isImagen) {
        const preds = Array.isArray(json.predictions) ? json.predictions : []
        const first = preds[0] as { bytesBase64Encoded?: string; mimeType?: string } | undefined
        if (first?.bytesBase64Encoded) {
          const mime = first.mimeType && /^image\/(png|webp|jpeg)$/i.test(first.mimeType) ? first.mimeType : 'image/png'
          return { ok: true, dataUrl: `data:${mime};base64,${first.bytesBase64Encoded}`, model }
        }
      } else {
        const candidates = Array.isArray(json.candidates) ? json.candidates : []
        for (const cand of candidates) {
          const parts = (cand as { content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } })
            ?.content?.parts
          if (!Array.isArray(parts)) continue
          for (const part of parts) {
            const b64 = part?.inlineData?.data
            const mime = part?.inlineData?.mimeType || 'image/png'
            if (typeof b64 === 'string' && b64.length > 0 && /^image\/(png|webp|jpeg)$/i.test(mime)) {
              return { ok: true, dataUrl: `data:${mime};base64,${b64}`, model }
            }
          }
        }
      }
      return { ok: false, message: 'Gemini 接口未返回图像数据，请确认所选模型支持生图。' }
    }

    // 分支 2：标准 OpenAI Images 兼容接口（兼容 b64_json 与 url 返回）
    const endpoint = baseUrl.endsWith('/images/generations') ? baseUrl : `${baseUrl}/images/generations`
    const bodyObj: Record<string, unknown> = {
      model,
      prompt: fullPrompt,
      n: 1,
      size: '1024x1024'
    }
    if (!/^gpt-image/i.test(model)) {
      bodyObj.response_format = 'b64_json'
    }

    const resp = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(bodyObj)
      },
      timeoutMs,
      signal
    )

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      return { ok: false, message: parseErrorStatusMessage(resp.status, errText, apiKey) }
    }

    const json = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string; mime_type?: string }>
    }
    const item = Array.isArray(json?.data) ? json.data[0] : undefined
    if (item?.b64_json && typeof item.b64_json === 'string') {
      const mime = item.mime_type && /^image\/(png|webp|jpeg)$/i.test(item.mime_type) ? item.mime_type : 'image/png'
      return { ok: true, dataUrl: `data:${mime};base64,${item.b64_json.replace(/\s+/g, '')}`, model }
    }

    if (item?.url && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
      const remaining = Math.max(3000, timeoutMs - (Date.now() - startedAt))
      const imgResp = await fetchWithTimeout(fetchImpl, item.url, { method: 'GET' }, remaining, signal)
      if (!imgResp.ok) {
        return { ok: false, message: `生图结果图片下载失败（HTTP ${imgResp.status}），请稍后重试。` }
      }
      const contentType = (imgResp.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase()
      if (!/^image\/(png|webp|jpeg|jpg)$/i.test(contentType)) {
        return { ok: false, message: '生图接口返回的资源不是受支持的图片格式。' }
      }
      const normalizedMime = contentType === 'image/jpg' ? 'image/jpeg' : contentType
      const arrayBuf = await imgResp.arrayBuffer()
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > 10 * 1024 * 1024) {
        return { ok: false, message: '生图结果文件为空或体积超出限制。' }
      }
      const b64 = Buffer.from(arrayBuf).toString('base64')
      return { ok: true, dataUrl: `data:${normalizedMime};base64,${b64}`, model }
    }

    return { ok: false, message: '生图接口未返回有效的图片内容（缺少 b64_json 或 url）。' }
  } catch (err) {
    if (signal?.aborted) {
      return { ok: false, message: '已取消生图请求。' }
    }
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      /abort|timeout/i.test(err instanceof Error ? err.message : String(err))
    if (isAbort) {
      return { ok: false, message: '生图 API 请求超时（30 秒），请检查网络连接或切换本机矢量模式。' }
    }
    const safeReason = redactSecretText(err instanceof Error ? err.message : String(err), apiKey)
    return {
      ok: false,
      message: `生图 API 调用失败：${safeReason.slice(0, 120) || '网络异常'}`
    }
  }
}
