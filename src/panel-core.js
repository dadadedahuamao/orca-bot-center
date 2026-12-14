// Pure panel state, filtering, pagination, and HTML rendering helpers.
// Shared by src/panel.js (browser frame) and src/panel.test.ts (Node unit tests).

export const STATUS_LABELS = {
  working: '工作中',
  waiting: '等你处理',
  idle: '空闲',
  paused: '已暂停'
}

export const GROUP_MEMBER_PROXY_SESSION_PREFIX = 'bot-group-member-'

export const CHATS_PARENT_COLLAPSE_KEY = '__chats_parent__'

export const PAGE_SIZE_OPTIONS = [10, 20, 50]

/**
 * 12 款（4×3）分组线性 SVG 图标库：
 * 前 8 款对齐原型核心图标（公共/地球、研发/代码、默认分组/叠层、团队/双人轮廓、专项/闪光、目标/靶心、运维/终端、归档/文件夹），
 * 后 4 款补齐常用线性图标（自动化/闪电、安全/盾牌、设计/画板、数据/数据库）。
 */
export const GROUP_ICONS = [
  {
    id: 'globe',
    label: '公共',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.5"/><path d="M2.4 8H13.6M8 2.2C9.5 3.8 10.3 5.8 10.3 8C10.3 10.2 9.5 12.2 8 13.8C6.5 12.2 5.7 10.2 5.7 8C5.7 5.8 6.5 3.8 8 2.2Z" stroke="currentColor" stroke-width="1.35"/></svg>'
  },
  {
    id: 'code',
    label: '研发',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 4.5L2.3 8L5.5 11.5M10.5 4.5L13.7 8L10.5 11.5M9.1 3.3L6.9 12.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'layers',
    label: '默认分组',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.4L13.5 5.4L8 8.4L2.5 5.4L8 2.4Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/><path d="M2.5 8.2L8 11.2L13.5 8.2M2.5 10.9L8 13.9L13.5 10.9" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'users',
    label: '团队',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6" cy="5.5" r="2.2" stroke="currentColor" stroke-width="1.45"/><path d="M2.2 12.6C2.6 10.4 4.1 9.4 6 9.4C7.9 9.4 9.4 10.4 9.8 12.6" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><circle cx="11.2" cy="6.2" r="1.7" stroke="currentColor" stroke-width="1.4"/><path d="M10.4 9.6C11.9 9.7 13.2 10.6 13.7 12.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  },
  {
    id: 'sparkles',
    label: '专项',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2L9.3 6.2L13.3 7.5L9.3 8.8L8 12.8L6.7 8.8L2.7 7.5L6.7 6.2L8 2.2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M12.5 2.4V4.4M11.5 3.4H13.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>'
  },
  {
    id: 'target',
    label: '目标',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.45"/><circle cx="8" cy="8" r="2.8" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="0.9" fill="currentColor"/></svg>'
  },
  {
    id: 'terminal',
    label: '运维',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.2" y="3" width="11.6" height="10" rx="2" stroke="currentColor" stroke-width="1.45"/><path d="M5 6.4L7.2 8.2L5 10M8.4 10H11" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'folder',
    label: '归档',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.2 4.6C2.2 3.8 2.8 3.2 3.6 3.2H6.4L7.7 4.7H12.4C13.2 4.7 13.8 5.3 13.8 6.1V11.6C13.8 12.4 13.2 13 12.4 13H3.6C2.8 13 2.2 12.4 2.2 11.6V4.6Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'bolt',
    label: '自动化',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9 2L3.6 8.8H8L7 14L12.4 7.2H8L9 2Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'shield',
    label: '安全',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2L13 4.2V7.8C13 10.9 10.9 13 8 14C5.1 13 3 10.9 3 7.8V4.2L8 2.2Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/><path d="M5.8 8.1L7.3 9.6L10.3 6.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  },
  {
    id: 'palette',
    label: '设计',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.3C4.8 2.3 2.3 4.8 2.3 8C2.3 11.2 4.8 13.7 8 13.7H8.8C9.6 13.7 10.2 13.1 10.2 12.3C10.2 11.9 10 11.6 9.8 11.3C9.6 11 9.5 10.7 9.5 10.4C9.5 9.7 10.1 9.1 10.8 9.1H11.8C12.9 9.1 13.7 8.3 13.7 7.2C13.7 4.4 11.1 2.3 8 2.3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="5.4" cy="7.2" r="0.85" fill="currentColor"/><circle cx="7.4" cy="5.2" r="0.85" fill="currentColor"/><circle cx="10.2" cy="5.8" r="0.85" fill="currentColor"/></svg>'
  },
  {
    id: 'database',
    label: '数据',
    svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><ellipse cx="8" cy="4.2" rx="5.2" ry="2" stroke="currentColor" stroke-width="1.45"/><path d="M2.8 4.2V8C2.8 9.1 5.1 10 8 10C10.9 10 13.2 9.1 13.2 8V4.2" stroke="currentColor" stroke-width="1.45"/><path d="M2.8 8V11.8C2.8 12.9 5.1 13.8 8 13.8C10.9 13.8 13.2 12.9 13.2 11.8V8" stroke="currentColor" stroke-width="1.45"/></svg>'
  }
]

const GROUP_ICON_MAP = new Map(GROUP_ICONS.map((item) => [item.id, item]))

export const AI_ICON_STYLES = [
  { id: 'vector', label: '极简矢量' },
  { id: 'cartoon', label: '扁平卡通' },
  { id: '3d', label: '3D 质感' },
  { id: 'pixel', label: '像素徽章' }
]

const MAX_CUSTOM_ICON_DATA_URL_LEN = 48 * 1024
const CUSTOM_ICON_DATA_URL_RE = /^data:image\/(?:png|webp|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/

/** 判断分组 icon 字段是否为安全的自定义图片 / AI SVG Data URL。 */
export function isCustomImageIcon(icon) {
  if (typeof icon !== 'string') return false
  const trimmed = icon.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_CUSTOM_ICON_DATA_URL_LEN && CUSTOM_ICON_DATA_URL_RE.test(trimmed)
}

/** 将 UTF-8 字符串安全编码为 base64（兼容浏览器与 Node.js 单测环境）。 */
function encodeUtf8Base64(text) {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(text, 'utf8').toString('base64')
  }
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

const FRONTEND_ALLOWED_SVG_TAGS = new Set([
  'svg', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'g',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'title', 'desc'
])

const FRONTEND_DANGEROUS_SVG_TAGS = [
  'script', 'foreignobject', 'iframe', 'object', 'embed', 'style',
  'animate', 'animatemotion', 'animatetransform', 'set', 'handler',
  'audio', 'video', 'metadata', 'image', 'feimage', 'use', 'a', 'link', 'meta'
]

const FRONTEND_ALLOWED_SVG_ATTRS = new Set([
  'xmlns', 'viewbox', 'width', 'height', 'fill', 'fill-opacity', 'fill-rule',
  'clip-rule', 'clip-path', 'mask', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-miterlimit', 'opacity', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'dx', 'dy', 'points', 'transform',
  'id', 'offset', 'stop-color', 'stop-opacity', 'gradientunits',
  'gradienttransform', 'spreadmethod', 'preserveaspectratio'
])

const FRONTEND_CANONICAL_ATTRS = {
  viewbox: 'viewBox',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  preserveaspectratio: 'preserveAspectRatio'
}

const FRONTEND_CANONICAL_TAGS = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath'
}

function decodeSvgEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16) || 32))
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10) || 32))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
}

function isFrontendSafeSvgAttr(attrLower, rawVal) {
  const val = String(rawVal || '').trim()
  if (!val) return false
  if (attrLower === 'xmlns') return val === 'http://www.w3.org/2000/svg'
  const compact = decodeSvgEntities(val).replace(/[\u0000-\u001f\s]+/g, '').toLowerCase()
  if (
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:') ||
    compact.includes('expression(') ||
    compact.includes('http://') ||
    compact.includes('https://') ||
    compact.includes('//')
  ) {
    return false
  }
  const urls = val.match(/url\s*\(([^)]*)\)/gi)
  if (urls) {
    for (const u of urls) {
      const inner = u.replace(/^url\s*\(\s*['"]?/, '').replace(/['"]?\s*\)$/, '').trim()
      if (!/^#[A-Za-z_][A-Za-z0-9_-]*$/.test(inner)) return false
    }
  }
  if (attrLower === 'id') return /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(val)
  if (attrLower === 'viewbox') return /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?$/.test(val)
  return true
}

/**
 * 前端严格白名单 SVG 清洗（用于本地 SVG 文件上传）：
 * 剥离 <script>/<foreignObject>/<image>/on* 事件/javascript:/外链 URL，
 * 并转为安全的 data:image/svg+xml;base64,... 字符串（限 32KB 以内）。
 */
export function sanitizeUploadedSvgText(rawSvg) {
  if (typeof rawSvg !== 'string') return null
  const trimmed = rawSvg.trim()
  const startIdx = trimmed.search(/<svg\b/i)
  const endIdx = trimmed.toLowerCase().lastIndexOf('</svg>')
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null

  let source = trimmed
    .slice(startIdx, endIdx + 6)
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')

  for (let pass = 0; pass < 3; pass += 1) {
    const before = source
    for (const tag of FRONTEND_DANGEROUS_SVG_TAGS) {
      source = source
        .replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '')
        .replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '')
    }
    if (source === before) break
  }

  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^<>]*?)(\/?)>/g
  const parts = []
  let sawSvg = false
  let hasVisual = false
  let m
  while ((m = tagRe.exec(source)) !== null) {
    const isClose = m[1] === '/'
    const tagLower = m[2].toLowerCase()
    const rawAttrs = m[3] || ''
    const isSelf = m[4] === '/'
    if (!FRONTEND_ALLOWED_SVG_TAGS.has(tagLower)) continue
    const canonicalTag = FRONTEND_CANONICAL_TAGS[tagLower] || tagLower
    if (isClose) {
      parts.push(`</${canonicalTag}>`)
      continue
    }
    if (tagLower === 'svg') {
      if (sawSvg) continue
      sawSvg = true
    } else if (['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path'].includes(tagLower)) {
      hasVisual = true
    }

    const cleanAttrs = []
    let hasXmlns = false
    let hasViewBox = false
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
    let am
    while ((am = attrRe.exec(rawAttrs)) !== null) {
      const attrLower = am[1].toLowerCase()
      const attrVal = am[2] ?? am[3] ?? am[4] ?? ''
      if (attrLower.startsWith('on') || attrLower === 'href' || attrLower === 'xlink:href' || attrLower === 'style') continue
      if (!FRONTEND_ALLOWED_SVG_ATTRS.has(attrLower)) continue
      if (!isFrontendSafeSvgAttr(attrLower, attrVal)) continue
      if (attrLower === 'xmlns') hasXmlns = true
      if (attrLower === 'viewbox') hasViewBox = true
      const canonicalAttr = FRONTEND_CANONICAL_ATTRS[attrLower] || attrLower
      cleanAttrs.push(`${canonicalAttr}="${escapeHtml(attrVal)}"`)
    }
    if (tagLower === 'svg') {
      if (!hasXmlns) cleanAttrs.unshift('xmlns="http://www.w3.org/2000/svg"')
      if (!hasViewBox) cleanAttrs.push('viewBox="0 0 64 64"')
    }
    parts.push(`<${canonicalTag}${cleanAttrs.length ? ' ' + cleanAttrs.join(' ') : ''}${isSelf ? '/>' : '>'}`)
  }

  if (!sawSvg || !hasVisual) return null
  const cleaned = parts.join('')
  if (!cleaned.startsWith('<svg') || !cleaned.endsWith('</svg>')) return null
  const withoutXmlns = cleaned.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
  if (/<script\b|<foreignobject\b|<image\b|<iframe\b|\bon[a-z]+\s*=|javascript:|vbscript:|https?:\/\//i.test(withoutXmlns)) {
    return null
  }
  const dataUrl = `data:image/svg+xml;base64,${encodeUtf8Base64(cleaned)}`
  if (dataUrl.length > MAX_CUSTOM_ICON_DATA_URL_LEN) return null
  return dataUrl
}

/** 根据分组名称一键生成贴合语境的图标描述灵感。 */
export function buildGroupInspirationPrompt(groupName) {
  const name = typeof groupName === 'string' ? groupName.trim() : ''
  if (!name) return '蓝白极简协作地球仪，清爽科技质感'
  if (/开发|研发|工程|技术|代码|前端|后端|测试|dev|code/i.test(name)) {
    return '靛蓝极简代码齿轮徽章，现代研发工具质感'
  }
  if (/公共|全局|通用|总部|综合|public|common/i.test(name)) {
    return '蓝白极简协作地球仪，清爽科技质感'
  }
  if (/安全|审计|风控|权限|shield|sec/i.test(name)) {
    return '翠绿极简科技护盾徽章，稳重现代质感'
  }
  if (/数据|分析|报表|库|data|bi/i.test(name)) {
    return '深蓝渐变数据柱状图徽章，清晰几何质感'
  }
  if (/设计|视觉|原型|创意|design|ui|ux/i.test(name)) {
    return '紫粉渐变调色画板徽章，轻盈创意质感'
  }
  if (/运维|部署|终端|监控|ops|devops/i.test(name)) {
    return '青蓝极简终端控制台徽章，利落工程质感'
  }
  if (/归档|文档|知识|阅读|doc|wiki/i.test(name)) {
    return '暖琥珀极简知识文件夹徽章，精致清晰质感'
  }
  return `${name}主题极简渐变徽章，清爽现代工具质感`
}

// 方案一（Linear / Apple 极简无框轻层级风）全套精致单色线性 SVG 图标集（0 廉价 Emoji）
export const S1_ICONS = {
  drag: '<svg width="12" height="14" viewBox="0 0 12 14" fill="none" aria-hidden="true"><circle cx="4" cy="3" r="1.05" fill="currentColor"/><circle cx="8" cy="3" r="1.05" fill="currentColor"/><circle cx="4" cy="7" r="1.05" fill="currentColor"/><circle cx="8" cy="7" r="1.05" fill="currentColor"/><circle cx="4" cy="11" r="1.05" fill="currentColor"/><circle cx="8" cy="11" r="1.05" fill="currentColor"/></svg>',
  chevron: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M5.25 3.5L8.75 7L5.25 10.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chatGroup: '<svg class="chat-badge-svg" width="26" height="26" viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><linearGradient id="bccChatBadgeBg" x1="4" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#10b981"/><stop offset="44%" stop-color="#06b6d4"/><stop offset="100%" stop-color="#3b5bdb"/></linearGradient><radialGradient id="bccChatBadgeGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(20 10) rotate(24) scale(36 22)"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.42"/><stop offset="60%" stop-color="#ffffff" stop-opacity="0.1"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><linearGradient id="bccChatBubbleBack" x1="28" y1="24" x2="52" y2="50" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.74"/><stop offset="100%" stop-color="#ccfbf1" stop-opacity="0.46"/></linearGradient><linearGradient id="bccChatBubbleFront" x1="12" y1="14" x2="44" y2="44" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#e0f7fa"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#bccChatBadgeBg)"/><rect width="64" height="64" rx="15" fill="url(#bccChatBadgeGlow)"/><rect x="1.25" y="1.25" width="61.5" height="61.5" rx="13.8" stroke="#ffffff" stroke-opacity="0.26" stroke-width="1.5"/><path d="M31 24.5H46.5C50.1 24.5 53 27.4 53 31V38.5C53 41.8 50.5 44.5 47.3 44.9L49 49.4C49.3 50.2 48.4 50.9 47.7 50.4L41.8 45H31C27.4 45 24.5 42.1 24.5 38.5V31C24.5 27.4 27.4 24.5 31 24.5Z" transform="translate(0 2)" fill="#0f172a" fill-opacity="0.16"/><path d="M31 24.5H46.5C50.1 24.5 53 27.4 53 31V38.5C53 41.8 50.5 44.5 47.3 44.9L49 49.4C49.3 50.2 48.4 50.9 47.7 50.4L41.8 45H31C27.4 45 24.5 42.1 24.5 38.5V31C24.5 27.4 27.4 24.5 31 24.5Z" fill="url(#bccChatBubbleBack)" stroke="#ffffff" stroke-opacity="0.48" stroke-width="1.1"/><path d="M19 14H37.5C41.9 14 45.5 17.6 45.5 22V31.5C45.5 35.9 41.9 39.5 37.5 39.5H24.2L16.7 44.7C15.9 45.2 14.9 44.5 15.1 43.6L16.5 39.2C13.3 38.2 11 35.1 11 31.5V22C11 17.6 14.6 14 19 14Z" transform="translate(0 2.4)" fill="#0f172a" fill-opacity="0.2"/><path d="M19 14H37.5C41.9 14 45.5 17.6 45.5 22V31.5C45.5 35.9 41.9 39.5 37.5 39.5H24.2L16.7 44.7C15.9 45.2 14.9 44.5 15.1 43.6L16.5 39.2C13.3 38.2 11 35.1 11 31.5V22C11 17.6 14.6 14 19 14Z" fill="url(#bccChatBubbleFront)"/><circle cx="21.45" cy="26.8" r="2.55" fill="#10b981"/><circle cx="28.25" cy="26.8" r="2.55" fill="#0891b2"/><circle cx="35.05" cy="26.8" r="2.55" fill="#3b5bdb"/></svg>',
  chat: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.8 4.8C2.8 3.8 3.6 3 4.6 3H11.4C12.4 3 13.2 3.8 13.2 4.8V9.2C13.2 10.2 12.4 11 11.4 11H6.8L4 13.2V11H4.6C3.6 11 2.8 10.2 2.8 9.2V4.8Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>',
  arrowUpRight: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3.5 8.5L8.5 3.5M8.5 3.5H4.5M8.5 3.5V7.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrowRight: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6H9.5M9.5 6L6.7 3.2M9.5 6L6.7 8.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  caretDown: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2.5 3.8L5 6.3L7.5 3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevronDown: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.6 4.4L6 7.8L9.4 4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.2V9.8M2.2 6H9.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  check: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.2L4.9 8.6L9.5 3.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alertCircle: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.8V8.5M8 11.1H8.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  gridTab: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" stroke-width="1.45"/><rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" stroke-width="1.45"/><rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" stroke-width="1.45"/><rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" stroke-width="1.45"/></svg>',
  aiSparkTab: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2L9.4 5.9L13.4 7.3L9.4 8.7L8 12.6L6.6 8.7L2.6 7.3L6.6 5.9L8 2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M12.6 2.3L13.1 3.7L14.5 4.2L13.1 4.7L12.6 6.1L12.1 4.7L10.7 4.2L12.1 3.7L12.6 2.3Z" fill="currentColor"/></svg>',
  uploadTab: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 10.5V3.2M8 3.2L5.2 6M8 3.2L10.8 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 10.8V12C3 12.6 3.5 13 4.1 13H11.9C12.5 13 13 12.6 13 12V10.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  uploadLarge: '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 10.8V3.2M8 3.2L5 6.2M8 3.2L11 6.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.8 10.8V12C2.8 12.6 3.3 13.1 3.9 13.1H12.1C12.7 13.1 13.2 12.6 13.2 12V10.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  closeX: '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  refreshSm: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M11.8 2.2V4.7H9.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevronUpSm: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.8 7.5L6 4.3L9.2 7.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bot: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3" y="4.5" width="10" height="8.2" rx="2.4" stroke="currentColor" stroke-width="1.45"/><path d="M8 2.2V4.5M5.8 8.6H5.85M10.2 8.6H10.25" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  globe: GROUP_ICON_MAP.get('globe').svg,
  code: GROUP_ICON_MAP.get('code').svg,
  layers: GROUP_ICON_MAP.get('layers').svg,
  users: GROUP_ICON_MAP.get('users').svg,
  sparkles: GROUP_ICON_MAP.get('sparkles').svg,
  target: GROUP_ICON_MAP.get('target').svg,
  terminal: GROUP_ICON_MAP.get('terminal').svg,
  folder: GROUP_ICON_MAP.get('folder').svg,
  bolt: GROUP_ICON_MAP.get('bolt').svg,
  shield: GROUP_ICON_MAP.get('shield').svg,
  palette: GROUP_ICON_MAP.get('palette').svg,
  database: GROUP_ICON_MAP.get('database').svg
}

/**
 * 解析分组对应的 12 款线性图标 ID（彻底杜绝任何廉价 Emoji 残留）。
 * 若当前分组使用自定义图片 / AI SVG Data URL，返回 'custom'。
 */
export function resolveGroupIconId(group) {
  const rawIcon = typeof group?.icon === 'string' ? group.icon.trim() : ''
  if (isCustomImageIcon(rawIcon)) {
    return 'custom'
  }
  if (rawIcon && GROUP_ICON_MAP.has(rawIcon)) {
    return rawIcon
  }
  if (rawIcon === 'wrench') return 'terminal'
  if (group?.kind === 'solo') return 'bot'
  if (group?.source === 'db' || group?.canOpenGroupChat) return 'chatGroup'

  const name = typeof group?.name === 'string' ? group.name : ''
  if (/公共|全局|通用|总部|总控|综合|public|common|global/i.test(name)) return 'globe'
  if (/开发|研发|工程|技术|代码|前端|后端|测试|dev|code|eng|tech/i.test(name)) return 'code'
  if (/设计|原型|视觉|创意|画板|design|ui|ux/i.test(name)) return 'palette'
  if (/数据|分析|算法|库|报表|data|bi|sql|db/i.test(name)) return 'database'
  if (/安全|权限|风控|审计|合规|sec|shield|auth/i.test(name)) return 'shield'
  if (/运维|部署|终端|基础|监控|ops|infra|devops/i.test(name)) return 'terminal'
  if (/自动|效率|加速|流|auto|bolt|workflow/i.test(name)) return 'bolt'
  if (/专项|攻坚|创新|实验|ai|spark/i.test(name)) return 'sparkles'
  if (/目标|项目|里程碑|产品|pm|okr|goal/i.test(name)) return 'target'
  if (/团队|协作|成员|组织|team|org/i.test(name)) return 'users'
  if (/归档|文档|知识|资料|archive|doc/i.test(name)) return 'folder'
  return 'layers'
}

/**
 * 解析可持久化的分组图标值：自定义 Data URL 原样保留，其余归一为 12 款预设键。
 */
export function resolveGroupIconValue(group) {
  const rawIcon = typeof group?.icon === 'string' ? group.icon.trim() : ''
  if (isCustomImageIcon(rawIcon)) return rawIcon
  const id = resolveGroupIconId(group)
  return GROUP_ICON_MAP.has(id) ? id : 'layers'
}

/**
 * 统一渲染分组图标（支持 12 款线性预设 SVG 与自定义圆角图片 / 安全 base64 SVG）。
 * 所有自定义图与 AI SVG 均通过 <img> 渲染，杜绝内联不可信 SVG DOM。
 */
export function renderGroupGlyphInnerHtml(group) {
  const rawIcon = typeof group?.icon === 'string' ? group.icon.trim() : ''
  if (isCustomImageIcon(rawIcon)) {
    return `<img class="group-custom-icon-img" src="${escapeHtml(rawIcon)}" alt="${escapeHtml(group?.name || '分组图标')}" />`
  }
  const iconId = resolveGroupIconId(group)
  if (iconId === 'bot') return S1_ICONS.bot
  if (iconId === 'chatGroup') return S1_ICONS.chatGroup
  const found = GROUP_ICON_MAP.get(iconId)
  return found ? found.svg : GROUP_ICON_MAP.get('layers').svg
}

/**
 * 渲染 4×3 共 12 款线性 SVG 预设网格内容（兼容旧单测，同时附带中文标签对齐三合一原型）。
 */
export function renderIconPopoverHtml(activeIconId) {
  const resolved = GROUP_ICON_MAP.has(activeIconId) ? activeIconId : ''
  return GROUP_ICONS.map(
    (ic) => `
      <button
        type="button"
        class="icon-opt${ic.id === resolved ? ' active' : ''}"
        data-pick-icon="${escapeHtml(ic.id)}"
        title="${escapeHtml(ic.label)}"
        aria-label="${escapeHtml(ic.label)}"
        role="option"
        aria-selected="${ic.id === resolved ? 'true' : 'false'}"
      >${ic.svg}<span class="preset-item-label">${escapeHtml(ic.label)}</span></button>
    `
  ).join('')
}

/**
 * 1:1 渲染三合一分组图标选择浮层（预设图标 / AI 生成 / 本地上传）。
 */
export function renderIconPickerPopoverHtml(pickerState = {}) {
  const tab = pickerState.tab === 'ai' || pickerState.tab === 'upload' ? pickerState.tab : 'preset'
  const groupName = typeof pickerState.groupName === 'string' && pickerState.groupName.trim() ? pickerState.groupName.trim() : '未命名分组'
  const groupCount = Number.isFinite(pickerState.groupCount) ? pickerState.groupCount : 0
  const activeIconId = typeof pickerState.activeIconId === 'string' ? pickerState.activeIconId : ''
  const aiStyle = AI_ICON_STYLES.some((s) => s.id === pickerState.aiStyle) ? pickerState.aiStyle : 'vector'
  const aiPrompt = typeof pickerState.aiPrompt === 'string' ? pickerState.aiPrompt : ''
  const aiStatus = pickerState.aiStatus === 'loading' || pickerState.aiStatus === 'ready' ? pickerState.aiStatus : 'idle'
  const aiDataUrl = typeof pickerState.aiDataUrl === 'string' ? pickerState.aiDataUrl : ''
  const aiEngineLabel = typeof pickerState.aiEngineLabel === 'string' ? pickerState.aiEngineLabel : ''
  const aiError = typeof pickerState.aiError === 'string' ? pickerState.aiError : ''
  const apiConfig = pickerState.apiConfig || {
    mode: 'vector',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-1',
    hasApiKey: false,
    maskedApiKey: ''
  }
  const isApi = apiConfig.mode === 'api'
  const apiConfigOpen = Boolean(pickerState.apiConfigOpen)
  const apiBaseDraft = typeof pickerState.apiBaseDraft === 'string' ? pickerState.apiBaseDraft : (apiConfig.baseUrl || 'https://api.openai.com/v1')
  const apiModelDraft = typeof pickerState.apiModelDraft === 'string' ? pickerState.apiModelDraft : (apiConfig.model || 'gpt-image-1')
  const apiKeyDraft = typeof pickerState.apiKeyDraft === 'string' ? pickerState.apiKeyDraft : ''
  const apiSaving = Boolean(pickerState.apiSaving)
  const uploadDataUrl = typeof pickerState.uploadDataUrl === 'string' ? pickerState.uploadDataUrl : ''
  const uploadError = typeof pickerState.uploadError === 'string' ? pickerState.uploadError : ''

  let bodyHtml = ''

  if (tab === 'preset') {
    bodyHtml = `
      <div class="pop-body">
        <div class="preset-grid" role="listbox" aria-label="预设图标列表">
          ${renderIconPopoverHtml(activeIconId)}
        </div>
      </div>
    `
  } else if (tab === 'ai') {
    let stageHtml = ''
    if (aiStatus === 'loading') {
      stageHtml = `
        <div class="ai-stage-card">
          <div class="ai-loading-row">
            <div class="skeleton-square"><span class="spin-ring"></span></div>
            <div class="loading-text-col">
              <div class="loading-title">${isApi ? '正在调用高清生图 API…' : '正在调用本机 AI 实时创作图标…'}</div>
              <div class="loading-sub">${isApi ? `模型：${escapeHtml(apiConfig.model || 'gpt-image-1')} · 自动裁切圆角` : '调用本机 Codex / Gemini / Claude 创作 · 最多等待 45 秒'}</div>
            </div>
          </div>
          <div class="ai-result-actions">
            <button type="button" class="btn btn-sm btn-ghost" data-pop-ai-cancel="1">取消生成</button>
          </div>
        </div>
      `
    } else if (aiStatus === 'ready' && isCustomImageIcon(aiDataUrl)) {
      stageHtml = `
        <div class="ai-stage-card">
          <div class="ai-result-row">
            <div class="preview-64-wrap" title="64×64 高清预览"><img src="${escapeHtml(aiDataUrl)}" alt="AI 生成图标预览" /></div>
            <div class="mini-context-col">
              <span class="mini-context-label">分组行 26px 缩略效果</span>
              <div class="mini-row-mock">
                <div class="mini-row-left">
                  <span class="mini-row-chevron" aria-hidden="true">${S1_ICONS.chevron}</span>
                  <span class="mini-22-wrap"><img src="${escapeHtml(aiDataUrl)}" alt="缩略预览" /></span>
                  <span class="mini-row-title">${escapeHtml(groupName)}</span>
                  <span class="mini-row-num">${groupCount}</span>
                </div>
              </div>
              ${aiEngineLabel ? `<span class="ai-engine-note" data-ai-engine-source="1">${escapeHtml(aiEngineLabel)}</span>` : ''}
            </div>
          </div>
          <div class="ai-result-actions">
            <button type="button" class="btn btn-ghost" data-pop-ai-regen="1">${S1_ICONS.refreshSm}<span>重新生成</span></button>
            <button type="button" class="btn btn-primary" data-pop-ai-apply="1">使用此图标</button>
          </div>
        </div>
      `
    } else {
      stageHtml = `
        <div class="ai-stage-card">
          ${aiError ? `<div class="ai-error-banner" role="alert">${S1_ICONS.alertCircle}<span>${escapeHtml(aiError)}</span></div>` : ''}
          <div class="ai-idle-box">
            <div class="ai-idle-desc">输入简短描述并选定风格，AI 将自动生成适配 26px 折叠行的清晰图标</div>
            <button type="button" class="btn btn-primary" data-pop-ai-start="1" style="width:100%;">${S1_ICONS.aiSparkTab}<span>AI 生成图标</span></button>
          </div>
        </div>
      `
    }

    const keyPlaceholder = apiConfig.hasApiKey
      ? `已保存密钥（${apiConfig.maskedApiKey || '****'}），留空保持不变`
      : '输入生图接口密钥（留空自动回退免配置模式）'

    bodyHtml = `
      <div class="pop-body">
        <div>
          <div class="ai-field-head">
            <label class="ai-field-label" for="aiPromptInput">描述想要的图标</label>
            <button type="button" class="inspire-btn" data-pop-inspire="1">填入「${escapeHtml(groupName)}」灵感</button>
          </div>
          <textarea
            id="aiPromptInput"
            class="ai-prompt-input"
            data-pop-ai-prompt="1"
            rows="2"
            maxlength="240"
            placeholder="例如：蓝白极简代码齿轮、温暖地球仪…"
          >${escapeHtml(aiPrompt)}</textarea>
        </div>

        <div class="style-pills" role="group" aria-label="图标风格">
          ${AI_ICON_STYLES.map(
            (s) =>
              `<button type="button" class="style-pill${aiStyle === s.id ? ' active' : ''}" data-pop-ai-style="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>`
          ).join('')}
        </div>

        ${stageHtml}
      </div>

      <div class="engine-footer">
        <div class="engine-status-row">
          <span class="engine-indicator">
            <span class="engine-dot${isApi ? ' api' : ''}"></span>
            <span>${isApi ? '当前：API 彩图模式（高清生图）' : '当前：本机 AI 矢量模式（免配置）'}</span>
          </span>
          <button type="button" class="engine-config-link" data-pop-toggle-api="1">
            <span>${apiConfigOpen ? '收起配置' : isApi ? '修改 API' : '配置生图 API'}</span>
            ${apiConfigOpen ? S1_ICONS.chevronUpSm : S1_ICONS.arrowUpRight}
          </button>
        </div>

        <div class="api-config-panel${apiConfigOpen ? '' : ' hidden'}">
          <div class="api-row">
            <label class="api-label" for="apiBaseInput">API Base URL</label>
            <input type="text" id="apiBaseInput" class="api-input" data-pop-api-base="1" value="${escapeHtml(apiBaseDraft)}" placeholder="https://api.openai.com/v1" autocomplete="off" />
          </div>
          <div class="api-row">
            <label class="api-label" for="apiKeyInput">API Key</label>
            <input type="password" id="apiKeyInput" class="api-input" data-pop-api-key="1" value="${escapeHtml(apiKeyDraft)}" placeholder="${escapeHtml(keyPlaceholder)}" autocomplete="new-password" />
          </div>
          <div class="api-row">
            <label class="api-label" for="apiModelInput">模型名</label>
            <input type="text" id="apiModelInput" class="api-input" data-pop-api-model="1" value="${escapeHtml(apiModelDraft)}" placeholder="例如 gpt-image-1 / imagen-3" autocomplete="off" />
          </div>
          <div class="api-actions">
            <button type="button" class="btn btn-sm btn-ghost" data-pop-use-vector="1"${apiSaving ? ' disabled' : ''}>切回免配置矢量</button>
            <button type="button" class="btn btn-sm btn-primary" data-pop-save-api="1"${apiSaving ? ' disabled' : ''}>${apiSaving ? '保存中…' : '保存并启用彩图'}</button>
          </div>
        </div>
      </div>
    `
  } else {
    if (isCustomImageIcon(uploadDataUrl)) {
      bodyHtml = `
        <div class="pop-body">
          <div class="ai-stage-card">
            <div class="ai-result-row">
              <div class="preview-64-wrap"><img src="${escapeHtml(uploadDataUrl)}" alt="上传图标预览" /></div>
              <div class="mini-context-col">
                <span class="mini-context-label">分组行 26px 缩略效果（已居中裁剪）</span>
                <div class="mini-row-mock">
                  <div class="mini-row-left">
                    <span class="mini-row-chevron" aria-hidden="true">${S1_ICONS.chevron}</span>
                    <span class="mini-22-wrap"><img src="${escapeHtml(uploadDataUrl)}" alt="缩略预览" /></span>
                    <span class="mini-row-title">${escapeHtml(groupName)}</span>
                    <span class="mini-row-num">${groupCount}</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="ai-result-actions">
              <button type="button" class="btn btn-ghost" data-pop-upload-replace="1">替换图片</button>
              <button type="button" class="btn btn-primary" data-pop-upload-apply="1">使用此图标</button>
            </div>
          </div>
        </div>
      `
    } else {
      bodyHtml = `
        <div class="pop-body">
          ${uploadError ? `<div class="ai-error-banner" role="alert">${S1_ICONS.alertCircle}<span>${escapeHtml(uploadError)}</span></div>` : ''}
          <div class="upload-dropzone" data-pop-upload-dropzone="1" role="button" tabindex="0" aria-label="点击选择或拖拽图片到此上传">
            <span class="upload-icon-circle" aria-hidden="true">${S1_ICONS.uploadLarge}</span>
            <div class="upload-title">点击选择或拖拽图片到此上传</div>
            <div class="upload-sub">支持 PNG / JPG / WebP / SVG · 自动居中裁剪缩放为圆角图标</div>
          </div>
        </div>
      `
    }
  }

  return `
    <div class="pop-tabs-bar">
      <div class="pop-seg-tabs" role="tablist" aria-label="图标来源切换">
        <button type="button" class="pop-tab-btn${tab === 'preset' ? ' active' : ''}" data-pop-tab="preset" role="tab" aria-selected="${tab === 'preset' ? 'true' : 'false'}">
          ${S1_ICONS.gridTab}<span>预设图标</span>
        </button>
        <button type="button" class="pop-tab-btn${tab === 'ai' ? ' active' : ''}" data-pop-tab="ai" role="tab" aria-selected="${tab === 'ai' ? 'true' : 'false'}">
          ${S1_ICONS.aiSparkTab}<span>AI 生成</span>
        </button>
        <button type="button" class="pop-tab-btn${tab === 'upload' ? ' active' : ''}" data-pop-tab="upload" role="tab" aria-selected="${tab === 'upload' ? 'true' : 'false'}">
          ${S1_ICONS.uploadTab}<span>本地上传</span>
        </button>
      </div>
      <button type="button" class="pop-close-x" data-pop-close="1" title="收起浮层" aria-label="收起图标浮层">${S1_ICONS.closeX}</button>
    </div>
    <div class="pop-content-wrap">${bodyHtml}</div>
  `
}

export function isGroupMemberProxySessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.trim().replace(/^chat:/, '').startsWith(GROUP_MEMBER_PROXY_SESSION_PREFIX)
}

export function isChatParentOpen(collapsed) {
  return !(collapsed && collapsed[CHATS_PARENT_COLLAPSE_KEY] === true)
}

export function isChatChildOpen(collapsed, groupId) {
  return Boolean(collapsed && groupId && collapsed[groupId] === false)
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
    managerCreateError: '',
    managerCreateName: '',
    managerReadonlyExpanded: false,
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
    return '已拦截打开成员 Bot 的内部群组代理会话，请直接点击群聊「进群聊」进入。'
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

function renderBotFallbackMark(bot) {
  const name = typeof bot?.name === 'string' ? bot.name.trim() : ''
  const initial = name ? name.slice(0, 1) : ''
  if (initial) {
    return `<span class="avatar-initial" aria-hidden="true">${escapeHtml(initial)}</span>`
  }
  return `<span class="avatar-svg-fallback" aria-hidden="true">${S1_ICONS.bot}</span>`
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
    return `<span class="avatar-placeholder${mini ? ' mini' : ''}"${keyAttr}${verAttr} data-avatar-mini="${mini ? '1' : '0'}" data-avatar-alt="${escapeHtml(bot?.name || '')}">${renderBotFallbackMark(bot)}</span>`
  }
  return renderBotFallbackMark(bot)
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
    const isNative = group.source === 'db' || Boolean(group.canOpenGroupChat)
    if (groupFilter === 'chats') {
      if (!isNative) continue
    } else if (groupFilter !== 'all' && groupFilter !== group.id) {
      continue
    }
    const matched = (group.bots || []).filter((b) => botMatchesFilter(b, state, group.name))
    if (matched.length === 0) continue
    sections.push({
      id: group.id,
      groupId: group.groupId || null,
      name: group.name,
      icon: group.icon || '',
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
        icon: 'bot',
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
  } else if (groupFilter === 'chats') {
    candidates = allGroups
      .filter((g) => g.source === 'db' || Boolean(g.canOpenGroupChat))
      .flatMap((g) => g.bots || [])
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

function isNativeGroupSection(section) {
  return Boolean(section && section.kind === 'group' && (section.source === 'db' || section.canOpenGroupChat))
}

function aggregateChatsRuntimeCounts(nativeSections) {
  const waitingKeys = new Set()
  const workingKeys = new Set()
  for (const section of nativeSections || []) {
    for (const bot of section.bots || []) {
      const key = getBotMemberKey(bot)
      if (bot.status === 'waiting') waitingKeys.add(key)
      else if (bot.status === 'working') workingKeys.add(key)
    }
  }
  return { waitingCount: waitingKeys.size, workingCount: workingKeys.size }
}

/**
 * 渲染方案一叠加真实头像组（25px，最多 3 个 + 溢出计数圆标）。
 */
function renderGroupStackedAvatarsHtml(section, state, size = 25, maxShow = 3) {
  const bots = section.bots || []
  if (bots.length === 0) {
    return `<span class="s1-glyph chat-parent-glyph">${S1_ICONS.chatGroup}</span>`
  }
  const shown = bots.slice(0, maxShow)
  const rest = bots.length - shown.length
  let html = '<span class="avatar-stack">'
  for (const bot of shown) {
    const avatarBg = bot.avatarColor || bot.accentColor || 'var(--bg-subtle)'
    const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)
    html += `<span class="stack-item"><span class="bot-avatar" style="width:${size}px;height:${size}px;background:${escapeHtml(avatarBg)};">${avatarInner}</span></span>`
  }
  if (rest > 0) {
    html += `<span class="stack-more" style="width:${size}px;height:${size}px;">+${rest}</span>`
  }
  html += '</span>'
  return html
}

/**
 * 渲染分组运行态轻文字提示（采用极简呼吸小圆点 + 轻文字计数）。
 */
function renderGroupStatusHtml(counts) {
  const parts = []
  if (counts.waitingCount > 0) {
    parts.push(`<span class="s1-wait-status"><span class="pulse-dot waiting"></span>${counts.waitingCount} 等你</span>`)
  }
  if (counts.workingCount > 0) {
    parts.push(`<span class="s1-run-status run-status"><span class="pulse-dot"></span>${counts.workingCount} 运行中</span>`)
  }
  if (parts.length > 0) {
    return parts.join('')
  }
  return '<span class="s1-idle-status idle-status">全部空闲</span>'
}

function buildGroupSummaryText(section) {
  if (section.latestPreview) {
    const prefix = section.latestAuthor ? `${section.latestAuthor}：` : ''
    return `${prefix}${section.latestPreview}`
  }
  const names = (section.bots || []).map((b) => b.name).join('、')
  return names ? `成员：${names}` : '点击进入群聊'
}

/**
 * 渲染二级具体群聊子行（1:1 对齐 option1-header-groups-v2.html，支持二级展开成员卡 + 常驻右侧进群聊入口）。
 */
function renderChatChildItemHtml(section, state, options = {}) {
  const { allowExpandMembers = true } = options
  const isChildOpen = allowExpandMembers && isChatChildOpen(state.collapsed, section.id)
  const groupSelected = state.selectedGroupId === section.id ? ' selected' : ''
  const summaryText = buildGroupSummaryText(section)
  const openTitle = section.canOpenGroupChat
    ? escapeHtml(`点击进入「${section.name}」群聊`)
    : escapeHtml(`「${section.name}」暂未关联本机群聊工作区，请从左侧边栏打开`)
  const enterBtnHtml = section.canOpenGroupChat
    ? `<button type="button" class="enter-chat-btn s1-enter-link" data-open-group="${escapeHtml(section.id)}" data-target-type="group" title="${openTitle}"><span>进群聊</span>${S1_ICONS.arrowUpRight}</button>`
    : `<button type="button" class="enter-chat-btn s1-enter-link muted" data-open-group="${escapeHtml(section.id)}" data-target-type="group" title="${openTitle}"><span>左侧栏打开</span></button>`

  const headAttrs = allowExpandMembers
    ? ` data-toggle-chat-child="${escapeHtml(section.id)}" role="button" tabindex="0" aria-expanded="${isChildOpen ? 'true' : 'false'}"`
    : ` data-open-group="${escapeHtml(section.id)}" data-target-type="group" role="button" tabindex="0"`

  let html = `<div class="chat-child-item${isChildOpen ? ' is-open' : ' collapsed'}" data-group="${escapeHtml(section.id)}">`
  html += `<div class="chat-child-head s1-native-wrap${groupSelected}"${headAttrs}>`
  html += `<div class="chat-child-left">`
  if (allowExpandMembers) {
    html += `<span class="chevron chevron-icon">${S1_ICONS.chevron}</span>`
  }
  html += renderGroupStackedAvatarsHtml(section, state, 25, 3)
  html += `<div class="chat-child-info">`
  html += `<div class="chat-child-top">`
  html += `<span class="chat-child-name">${escapeHtml(section.name)}</span>`
  html += `<span class="group-count s1-count">${section.bots.length}</span>`
  html += renderGroupStatusHtml(section)
  html += `</div>`
  html += `<div class="chat-child-preview" title="${escapeHtml(summaryText)}">${escapeHtml(summaryText)}</div>`
  html += `</div>`
  html += `</div>`
  html += enterBtnHtml
  html += `</div>`

  if (allowExpandMembers && isChildOpen) {
    html += `<div class="chat-child-members"><div class="bot-container bot-grid s1-members">`
    for (const bot of section.bots) {
      html += renderBotCardHtml(bot, state)
    }
    html += `</div></div>`
  }

  html += `</div>`
  return html
}

/**
 * 渲染一级「群聊」总折叠行（与自定义分组完全平级、同规格的一级折叠行，展开后列出具体群聊行）。
 */
function renderChatsSectionHtml(nativeSections, state, options = {}) {
  const { allowExpandMembers = true, showDrag = true } = options
  const parentOpen = isChatParentOpen(state.collapsed)
  const runtime = aggregateChatsRuntimeCounts(nativeSections)

  let html = `<div class="group-block s1-group s1-chat-parent-group ${parentOpen ? 'is-open' : 'collapsed'}" data-group="${CHATS_PARENT_COLLAPSE_KEY}">`
  html += `<div class="group-row-head s1-row-head chats-parent-head" data-toggle-chat-parent="1" role="button" tabindex="0" aria-expanded="${parentOpen ? 'true' : 'false'}">`
  html += `<span class="group-head-left s1-head-left">`
  if (showDrag) {
    html += `<span class="drag-handle" draggable="true" data-drag-group="${CHATS_PARENT_COLLAPSE_KEY}" title="拖动调整排序" aria-label="拖动调整排序">${S1_ICONS.drag}</span>`
  }
  html += `<span class="chevron chevron-icon">${S1_ICONS.chevron}</span>`
  html += `<span class="group-glyph s1-glyph chat-parent-glyph">${S1_ICONS.chatGroup}</span>`
  html += `<span class="group-name s1-group-name">群聊</span>`
  html += `<span class="group-count s1-count">${nativeSections.length}</span>`
  html += `</span>`
  html += `<span class="group-head-right s1-head-right">${renderGroupStatusHtml(runtime)}</span>`
  html += `</div>`

  if (parentOpen) {
    html += `<div class="chat-children-list">`
    for (const section of nativeSections) {
      html += renderChatChildItemHtml(section, state, { allowExpandMembers })
    }
    html += `</div>`
  }

  html += `</div>`
  return html
}

/**
 * 渲染方案一展开态通透轻白 Bot 成员卡（100% 保留头像、状态、节点、动态、历史会话与进入对话，0 廉价 Emoji）。
 */
function renderBotCardHtml(bot, state) {
  const sel = bot.id === state.selectedBotId && bot.host === state.selectedBotHost ? 'selected' : ''
  const paused = bot.status === 'paused' ? 'paused-card' : ''
  const tone = botStatusTone(bot)
  const statusText = botStatusLabel(bot)
  const taskText = resolveBotTaskText(bot)
  const titleAttr = escapeHtml(botOpenError(bot) || `${bot.name}${bot.specialty ? '：' + bot.specialty : ''}`)
  const avatarBg = bot.avatarColor || bot.accentColor || 'var(--bg-subtle)'
  const avatarInner = renderAvatarInnerHtml(bot, state.snapshot, state.avatarCache, false)
  const isChatsOpen = state.expandedChatsBot && state.expandedChatsBot.id === bot.id && state.expandedChatsBot.host === bot.host

  let statusRightHtml = ''
  if (tone === 'working') {
    statusRightHtml = `<span class="s1-run-status run-status"><span class="pulse-dot"></span>${escapeHtml(statusText)}</span>`
  } else if (tone === 'waiting') {
    statusRightHtml = `<span class="s1-wait-status"><span class="pulse-dot waiting"></span>${escapeHtml(statusText)}</span>`
  } else if (tone === 'offline') {
    statusRightHtml = `<span class="card-meta offline"><span class="dot offline"></span>${escapeHtml(statusText)}</span>`
  } else if (bot.roleLabel) {
    statusRightHtml = `<span class="bot-role-tag s1-member-role">${escapeHtml(bot.roleLabel)}</span>`
  } else {
    statusRightHtml = `<span class="card-meta ${escapeHtml(tone)}"><span class="dot ${escapeHtml(tone)}"></span>${escapeHtml(statusText)}</span>`
  }

  let html = `<div class="bot-card s1-member-card ${sel} ${paused}" data-open-bot="${escapeHtml(bot.id)}" data-target-type="bot" data-bot-host="${escapeHtml(bot.host)}" title="${titleAttr}">`
  html += `<div class="bot-card-top s1-member-row">`
  html += `<div class="avatar-box avatar-wrap">`
  html += `<div class="avatar-circle" style="background:${escapeHtml(avatarBg)}">${avatarInner}</div>`
  html += `<span class="avatar-status-dot status-badge-dot ${escapeHtml(tone)}"></span>`
  html += `</div>`
  html += `<div class="bot-card-main s1-member-body">`
  html += `<div class="bot-name-line s1-member-top">`
  html += `<div class="card-name bot-name s1-member-name"><span>${escapeHtml(bot.name)}</span></div>`
  html += `<div class="s1-member-badges">`
  if (bot.isRemote) {
    html += `<span class="remote-tag" title="远端节点：${escapeHtml(bot.hostLabel)}">${escapeHtml(shortHostBadge(bot.hostLabel))}</span>`
  }
  html += statusRightHtml
  html += `</div>`
  html += `</div>`
  html += `<div class="card-task bot-task s1-member-task" title="${escapeHtml(taskText)}">${escapeHtml(taskText)}</div>`
  html += `</div>`
  html += `</div>`
  html += `<div class="bot-card-foot card-foot">`
  html += `<button type="button" class="chats-count-btn chat-count-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="展开 ${bot.chatsCount} 个会话"><span>${bot.chatsCount} 会话</span><span class="caret-icon">${S1_ICONS.caretDown}</span></button>`
  html += `<div class="foot-right card-foot-right">`
  if ((tone === 'working' || tone === 'waiting' || tone === 'offline') && bot.roleLabel) {
    html += `<span class="foot-state s1-member-role-sub">${escapeHtml(bot.roleLabel)}</span>`
  } else if (tone !== 'working' && tone !== 'waiting' && tone !== 'offline' && bot.roleLabel) {
    html += `<span class="foot-state card-meta ${escapeHtml(tone)}"><span class="dot ${escapeHtml(tone)}"></span>${escapeHtml(statusText)}</span>`
  }
  html += `<span class="enter-bot-link card-enter-hint"><span>进入对话</span>${S1_ICONS.arrowRight}</span>`
  html += `</div>`
  html += `</div>`
  html += `</div>`
  return html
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
  html += '<div class="table-wrap hover-scroll">'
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
    html += `<td class="col-chats"><button type="button" class="chats-trigger-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="查看历史会话"><span>${bot.chatsCount} 会话</span><span class="caret-icon">${S1_ICONS.caretDown}</span></button></td>`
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
    html += `<button type="button" class="row-chats-btn${isChatsOpen ? ' active' : ''}" data-chats-bot="${escapeHtml(bot.id)}" aria-expanded="${isChatsOpen ? 'true' : 'false'}" title="查看历史会话"><span>${bot.chatsCount} 会话</span><span class="caret-icon">${S1_ICONS.caretDown}</span></button>`
    html += `<span class="row-enter-link">进入对话</span>`
    html += `</div></div></div></div>`
  })
  html += '</div>'

  // 分页栏（默认 10 条/页，提供 10/20/50 条/页）
  html += '<div class="pagination-bar">'
  html += `<span class="pagination-info">共 ${paged.total} 个成员 · 第 <strong class="page-num-black">${paged.page}</strong> / <strong class="page-num-black">${paged.totalPages}</strong> 页</span>`
  html += '<div class="pagination-controls">'
  html += '<div class="select-box sm"><select class="custom-select page-size-select" data-page-size="1" aria-label="每页条数">'
  for (const size of PAGE_SIZE_OPTIONS) {
    html += `<option value="${size}"${paged.pageSize === size ? ' selected' : ''}>${size} 条/页</option>`
  }
  html += `</select><span class="select-chevron" aria-hidden="true">${S1_ICONS.chevronDown}</span></div>`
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

  // 列表视图：按唯一 Bot 去重并分页渲染，同时保留新版可折叠「群聊」快捷区
  if (state.view === 'list') {
    const uniqueBots = getFilteredUniqueBots(state.snapshot, state)
    if (!sections.length && uniqueBots.length === 0) {
      return renderEmptyStateHtml(state)
    }
    let listOut = ''
    const nativeSections = (sections || []).filter((s) => isNativeGroupSection(s))
    if (nativeSections.length > 0) {
      listOut += '<div class="list-native-groups">'
      listOut += renderChatsSectionHtml(nativeSections, state, { allowExpandMembers: false, showDrag: false })
      listOut += '</div>'
    }
    listOut += renderTableViewHtml(uniqueBots, state)
    return listOut
  }

  if (!sections.length) {
    return renderEmptyStateHtml(state)
  }

  const customSections = sections.filter((s) => s.kind !== 'solo' && !isNativeGroupSection(s))
  const soloSections = sections.filter((s) => s.kind === 'solo')
  const nativeSections = sections.filter((s) => isNativeGroupSection(s))

  const renderFlatGroupBlock = (section) => {
    const isCollapsed = Boolean(state.collapsed[section.id])
    const isOpen = !isCollapsed
    let out = `<div class="group-block s1-group ${isOpen ? 'is-open' : 'collapsed'}" data-group="${escapeHtml(section.id)}">`
    out += `<div class="group-row-head s1-row-head" data-toggle-group="${escapeHtml(section.id)}" role="button" tabindex="0" aria-expanded="${isOpen ? 'true' : 'false'}">`
    out += `<span class="group-head-left s1-head-left">`
    out += `<span class="drag-handle" draggable="true" data-drag-group="${escapeHtml(section.id)}" title="拖动调整排序" aria-label="拖动调整排序">${S1_ICONS.drag}</span>`
    out += `<span class="chevron chevron-icon">${S1_ICONS.chevron}</span>`
    const isArtIcon = isCustomImageIcon(section.icon)
    out += `<span class="group-glyph s1-glyph${isArtIcon ? ' is-art' : ''}">${renderGroupGlyphInnerHtml(section)}</span>`
    out += `<span class="group-name s1-group-name">${escapeHtml(section.name)}</span>`
    out += `<span class="group-count s1-count">${section.bots.length}</span>`
    out += `</span>`
    out += `<span class="group-head-right s1-head-right">${renderGroupStatusHtml(section)}</span>`
    out += `</div>`
    if (isOpen) {
      out += `<div class="custom-members-pad"><div class="bot-container bot-grid s1-members">`
      for (const bot of section.bots) {
        out += renderBotCardHtml(bot, state)
      }
      out += `</div></div>`
    }
    out += `</div>`
    return out
  }

  // 所有一级分组（自定义分组、群聊、独立 Bot）完全平级排列在最外层，无多余静态分区小标题
  const topItems = []
  for (const section of customSections) {
    topItems.push({
      orderIds: [section.id],
      render: () => renderFlatGroupBlock(section)
    })
  }
  if (nativeSections.length > 0) {
    topItems.push({
      orderIds: [CHATS_PARENT_COLLAPSE_KEY, ...nativeSections.map((s) => s.id)],
      render: () => renderChatsSectionHtml(nativeSections, state, { allowExpandMembers: true, showDrag: true })
    })
  }
  for (const section of soloSections) {
    topItems.push({
      orderIds: [section.id],
      render: () => renderFlatGroupBlock(section)
    })
  }

  const order = Array.isArray(state?.groupOrder) ? state.groupOrder : []
  if (order.length > 0 && topItems.length > 1) {
    const rank = new Map(order.map((id, idx) => [id, idx]))
    const resolveRank = (item) => {
      let best = Number.MAX_SAFE_INTEGER
      for (const id of item.orderIds) {
        if (rank.has(id)) {
          best = Math.min(best, rank.get(id))
        }
      }
      return best
    }
    topItems.sort((a, b) => resolveRank(a) - resolveRank(b))
  }

  let html = '<div class="s1-wrap">'
  for (const item of topItems) {
    html += item.render()
  }
  html += '</div>'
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
      return `<button type="button" class="status-pill pill ${active}" data-status="${d.key}">${dotHtml}${escapeHtml(d.label)}</button>`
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
  if (native.length > 0) {
    const allChatsSel = activeGroupFilter === 'chats' ? ' selected' : ''
    options.push(`<option value="chats"${allChatsSel}>群聊 (${native.length})</option>`)
    for (const g of native) {
      const sel = activeGroupFilter === g.id ? ' selected' : ''
      options.push(`<option value="${escapeHtml(g.id)}"${sel}>[群聊] ${escapeHtml(g.name)} (${(g.bots || []).length})</option>`)
    }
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

  html += `<div class="chats-drawer-body hover-scroll">`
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
    html += `<span class="chat-open-arrow"><span>进入</span>${S1_ICONS.arrowRight}</span>`
    html += `</div></div>`
    if (preview) {
      html += `<div class="chat-item-preview">${escapeHtml(preview.slice(0, 76))}</div>`
    }
    html += `</div>`
  }
  html += `</div>`
  return html
}

/**
 * 渲染新版「群组管理」弹窗主体（1:1 复刻 group-manager-redesign-v3.html）。
 */
export function renderManagerHtml(
  draftGroups,
  allBots,
  snapshot,
  avatarCache,
  activeDraftGroupId = null,
  confirmDeleteId = null,
  memberFilter = 'all',
  options = {}
) {
  const {
    createError = '',
    createInputValue = '',
    readonlyExpanded = false,
    iconPopoverGroupId = null
  } = options || {}

  const dbGroups = (snapshot?.nativeGroups || snapshot?.groups || snapshot?.teams || []).filter((g) => g.source === 'db')
  const safeDrafts = Array.isArray(draftGroups) ? draftGroups : []
  const safeBots = Array.isArray(allBots) ? allBots : []
  const selectedId =
    safeDrafts.some((g) => g.id === activeDraftGroupId)
      ? activeDraftGroupId
      : safeDrafts[0]?.id || null

  // 预先构建每个成员当前所属的自定义分组映射
  const ownerGroupByBot = new Map()
  for (const g of safeDrafts) {
    for (const bot of safeBots) {
      const mKey = getBotMemberKey(bot)
      if ((g.botIds || []).includes(mKey) || (g.botIds || []).includes(bot.id)) {
        ownerGroupByBot.set(mKey, g)
      }
    }
  }

  let html = '<div class="manager-grid modal-body">'

  // 左栏：新建输入框（就地校验）+ 自定义分组列表 + 底部折叠「群聊 (N) · 只读同步」
  html += '<aside class="manager-sidebar sidebar hover-scroll">'
  html += '<div class="sidebar-top">'
  html += `<div class="sidebar-kicker"><span>自定义分组 (${safeDrafts.length})</span></div>`

  html += '<div class="create-field">'
  html += '<div class="create-row manager-inline-create">'
  html += `<input type="text" class="create-input manager-create-input${createError ? ' is-error' : ''}" data-mgr-new-name="1" value="${escapeHtml(createInputValue)}" placeholder="输入新分组名称…" maxlength="24" autocomplete="off" />`
  html += `<button type="button" class="create-btn" data-mgr-add="1">${S1_ICONS.plus}<span>新建</span></button>`
  html += '</div>'
  html += `<div class="inline-error-msg${createError ? '' : ' hidden'}" data-mgr-create-error="1" role="alert">${S1_ICONS.alertCircle}<span>${escapeHtml(createError || '请输入新分组名称')}</span></div>`
  html += '</div>'

  if (safeDrafts.length === 0) {
    html += '<div class="empty-state-box manager-empty-tip" style="padding:18px 10px;">暂无自定义分组，在上方输入名称新建</div>'
  } else {
    html += '<div class="group-nav-list manager-nav-list">'
    for (const group of safeDrafts) {
      const active = group.id === selectedId ? 'active' : ''
      const count = safeBots.filter((bot) => {
        const mKey = getBotMemberKey(bot)
        return (group.botIds || []).includes(mKey) || (group.botIds || []).includes(bot.id)
      }).length
      const isArtNav = isCustomImageIcon(group.icon)
      html += `<button type="button" class="group-nav-item manager-nav-item ${active}" data-mgr-select="${escapeHtml(group.id)}">`
      html += `<span class="nav-left manager-nav-left"><span class="nav-glyph manager-nav-icon${isArtNav ? ' is-art' : ''}">${renderGroupGlyphInnerHtml(group)}</span><span class="nav-name manager-nav-name">${escapeHtml(group.name || '未命名分组')}</span></span>`
      html += `<span class="nav-count manager-nav-count">${count}</span>`
      html += `</button>`
    }
    html += '</div>'
  }
  html += '</div>'

  // 左下角：改名「群聊 (N) · 只读同步」，默认折叠为单行极简条
  if (dbGroups.length > 0) {
    html += `<div class="readonly-chats-footer${readonlyExpanded ? ' open' : ''}">`
    html += `<button type="button" class="readonly-toggle-btn" data-mgr-toggle-readonly="1" aria-expanded="${readonlyExpanded ? 'true' : 'false'}">`
    html += `<span class="readonly-toggle-left"><span class="readonly-title">群聊 (${dbGroups.length})</span><span class="readonly-tag">只读同步</span></span>`
    html += `<span class="readonly-chevron" aria-hidden="true">${S1_ICONS.chevronDown}</span>`
    html += `</button>`
    html += '<div class="readonly-panel">'
    for (const g of dbGroups) {
      const names = (g.bots || []).map((b) => b.name).join('、') || '暂无成员'
      html += `<div class="readonly-chat-card">`
      html += `<div class="readonly-chat-head"><span class="readonly-chat-name">${S1_ICONS.chat}<span>${escapeHtml(g.name)}</span></span><span class="readonly-chat-count">${(g.bots || []).length} 人</span></div>`
      html += `<div class="readonly-chat-members" title="${escapeHtml(names)}">${escapeHtml(names)}</div>`
      html += `</div>`
    }
    html += '</div>'
    html += '</div>'
  }
  html += '</aside>'

  // 右栏：精致线性 SVG 图标选择器 + 组名输入 + 轻量删除 + 柔和分段筛选 + 清透成员归属网格
  html += '<section class="manager-detail detail-pane hover-scroll">'
  const activeGroup = safeDrafts.find((g) => g.id === selectedId)
  if (!activeGroup) {
    html += '<div class="empty-state-box manager-detail-empty">'
    html += '请在左侧选择或新建一个自定义分组以分配成员'
    html += '</div>'
  } else {
    const selectedCount = safeBots.filter((bot) => {
      const mKey = getBotMemberKey(bot)
      return (activeGroup.botIds || []).includes(mKey) || (activeGroup.botIds || []).includes(bot.id)
    }).length
    const unassignedCount = safeBots.filter((bot) => !ownerGroupByBot.has(getBotMemberKey(bot))).length
    const resolvedIconId = resolveGroupIconId(activeGroup)

    html += `<div class="manager-editor" data-mgr-group="${escapeHtml(activeGroup.id)}">`

    // 顶部编辑行：线性 SVG 图标选择器按钮 + 组名输入框 + 轻量删除
    const isArtActive = isCustomImageIcon(activeGroup.icon)
    const isPopOpen = iconPopoverGroupId === activeGroup.id
    html += '<div class="detail-top-row manager-editor-top">'
    html += `<button type="button" class="icon-picker-trigger${isPopOpen ? ' open' : ''}" data-mgr-icon-trigger="${escapeHtml(activeGroup.id)}" data-current-icon="${escapeHtml(resolvedIconId)}" title="点击打开三合一分组图标选择器" aria-label="更换分组图标" aria-haspopup="dialog" aria-expanded="${isPopOpen ? 'true' : 'false'}">`
    html += `<span class="icon-picker-glyph${isArtActive ? ' is-art' : ''}">${renderGroupGlyphInnerHtml(activeGroup)}</span>`
    html += `<span class="icon-picker-caret" aria-hidden="true">${S1_ICONS.chevronDown}</span>`
    html += `</button>`
    html += `<input type="text" class="group-name-input manager-name-input" data-mgr-name="${escapeHtml(activeGroup.id)}" value="${escapeHtml(activeGroup.name)}" placeholder="输入分组名称" maxlength="24" aria-label="当前分组名称" />`
    if (confirmDeleteId === activeGroup.id) {
      html += `<button type="button" class="btn btn-sm btn-danger-solid danger-solid-btn" data-mgr-delete-confirm="${escapeHtml(activeGroup.id)}">确认删除</button>`
      html += `<button type="button" class="btn btn-sm btn-ghost ghost-btn" data-mgr-delete-cancel="1">取消</button>`
    } else {
      html += `<button type="button" class="delete-group-btn danger-btn" data-mgr-delete="${escapeHtml(activeGroup.id)}">删除分组</button>`
    }
    html += '</div>'

    // 成员分配标题栏 + Apple / Linear 柔和分段筛选器
    html += '<div class="assign-toolbar manager-members-bar">'
    html += `<div class="assign-title-wrap"><span class="assign-title">成员分配</span><span class="assign-ratio-pill">已选 ${selectedCount} / ${safeBots.length}</span></div>`
    html += '<div class="filter-segmented manager-filter-tabs" role="group" aria-label="成员筛选">'
    const normalizedFilter = memberFilter === 'current' ? 'assigned' : memberFilter
    const filterTabs = [
      { key: 'all', label: '全部' },
      { key: 'assigned', label: `本组 (${selectedCount})` },
      { key: 'unassigned', label: unassignedCount > 0 ? `未分组 (${unassignedCount})` : '未分组' }
    ]
    for (const tab of filterTabs) {
      const isAct = normalizedFilter === tab.key ? 'active' : ''
      html += `<button type="button" class="filter-seg-btn mgr-tab-btn ${isAct}" data-mgr-filter="${tab.key}">${escapeHtml(tab.label)}</button>`
    }
    html += '</div></div>'

    // 成员卡片网格
    const filteredBots = safeBots.filter((bot) => {
      const mKey = getBotMemberKey(bot)
      const owner = ownerGroupByBot.get(mKey)
      if (normalizedFilter === 'assigned') return owner?.id === activeGroup.id
      if (normalizedFilter === 'unassigned') return !owner
      return true
    })

    if (filteredBots.length === 0) {
      const emptyMsg =
        normalizedFilter === 'unassigned'
          ? `全部 ${safeBots.length} 位成员均已归属自定义分组，当前无未分组成员。`
          : '当前分组暂无成员，切回「全部」点击任意成员即可加入。'
      html += `<div class="empty-state-box">${escapeHtml(emptyMsg)}</div>`
    } else {
      html += '<div class="member-grid manager-member-grid member-chips">'
      for (const bot of filteredBots) {
        const memberKey = getBotMemberKey(bot)
        const owner = ownerGroupByBot.get(memberKey)
        const assigned = owner?.id === activeGroup.id
        const inOtherGroup = owner && owner.id !== activeGroup.id ? owner : null
        const avatarBg = bot.avatarColor || bot.accentColor || 'var(--bg-subtle)'
        const avatarInner = renderAvatarInnerHtml(bot, snapshot, avatarCache, false)

        let originHtml = ''
        let hoverHint = ''
        if (assigned) {
          originHtml = '<span class="member-origin in-this">已在本组</span>'
          hoverHint = '移出'
        } else if (inOtherGroup) {
          originHtml = `<span class="member-origin in-other">当前在「${escapeHtml(inOtherGroup.name)}」</span>`
          hoverHint = '移入'
        } else {
          originHtml = '<span class="member-origin unassigned">未分组</span>'
          hoverHint = '+ 加入'
        }

        html += `<button type="button" class="member-card mgr-member-card member-chip${assigned ? ' selected assigned' : ''}${inOtherGroup ? ' other-group' : ''}" data-mgr-toggle-bot="${escapeHtml(activeGroup.id)}::${escapeHtml(memberKey)}">`
        html += '<span class="member-card-left">'
        html += `<span class="check-circle mgr-check${assigned ? ' checked' : ''}" aria-hidden="true">${S1_ICONS.check}</span>`
        html += `<span class="bot-avatar mgr-member-av" style="background:${escapeHtml(avatarBg)}">${avatarInner}</span>`
        html += '<span class="member-info mgr-member-info">'
        html += `<span class="member-top mgr-member-name-line"><span class="member-name mgr-member-name">${escapeHtml(bot.name)}</span>`
        if (bot.roleLabel) {
          html += `<span class="role-chip">${escapeHtml(bot.roleLabel)}</span>`
        }
        html += '</span>'
        html += originHtml
        html += '</span>'
        html += '</span>'
        html += `<span class="hover-action-hint">${hoverHint}</span>`
        html += '</button>'
      }
      html += '</div>'
    }

    html += '</div>'
  }
  html += '</section>'

  html += '</div>'
  return html
}
