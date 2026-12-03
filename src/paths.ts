import type { Course } from './model'

const mime: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  vtt: 'text/vtt',
  srt: 'text/plain',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/plain',
  xml: 'application/xml',
  zip: 'application/zip',
}
export function typeOf(path: string) {
  return mime[path.split('.').at(-1)?.toLowerCase() ?? ''] || 'application/octet-stream'
}

export function archivePath(name: string) {
  if (name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f]/.test(name)) {
    throw new Error('The ZIP contains an invalid file path.')
  }
  const parts = name.split('/')
  if (parts.some((part) => part === '..') || /^[a-z]:/i.test(name)) {
    throw new Error('The ZIP contains an invalid file path.')
  }
  return parts.filter((part) => part && part !== '.').join('/')
}

export function entryPoint(paths: string[]) {
  const indexes = paths.filter((path) => /(^|\/)index\.html?$/i.test(path))
  return (
    indexes.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0] ||
    paths.find((path) => typeOf(path) === 'text/html')
  )
}

export const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')
export const decodePath = (path: string) => path.split('/').map(decodeURIComponent).join('/')
const placeholder = 'https://offline.invalid'

export function parseURL(value: string, base?: string) {
  try {
    return new URL(value, base)
  } catch {
    return null
  }
}

export function resolver(course: Pick<Course, 'paths' | 'entry' | 'source'>) {
  const paths = new Set(course.paths)
  const root = course.entry.slice(0, course.entry.lastIndexOf('/') + 1)
  const source = course.source ? parseURL(course.source) : null
  const origin = source?.origin || placeholder
  const prefix = source ? source.pathname.replace(/[^/]*$/, '') : '/'
  return (ref: string, from: string) => {
    const base = origin + prefix + encodePath(from.startsWith(root) ? from.slice(root.length) : from)
    const url = parseURL(ref, base)
    if (!url || !['http:', 'https:'].includes(url.protocol)) return {}
    if (url.origin === origin) {
      try {
        const raw = decodePath(url.pathname)
        const local = raw.slice(1)
        const candidates = raw.startsWith(prefix)
          ? [root + raw.slice(prefix.length), local, root + local]
          : [local, root + local]
        for (const candidate of candidates) {
          const directory = candidate.replace(/\/$/, '')
          const indexes = directory
            ? [directory + '/index.html', directory + '/index.htm']
            : [course.entry]
          const path = [candidate, ...indexes].find((item) => paths.has(item))
          if (path) return { path, hash: url.hash, query: url.search }
        }
      } catch {
        return {}
      }
    }
    if (url.origin === origin && (origin === placeholder || url.pathname.startsWith(prefix))) {
      return { missing: ref, external: origin === placeholder ? undefined : url.href }
    }
    return { external: url.href }
  }
}

export function resourceURL(id: string, path: string) {
  return new URL('courses/' + id + '/' + encodePath(path), document.baseURI).href
}
