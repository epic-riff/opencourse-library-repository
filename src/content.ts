import { cssLinks } from './course-css'
import type { Course, Location } from './model'
import { resolver, typeOf } from './paths'
import { getResource } from './storage'
import readerBridge from './reader-bridge.js?raw'

export function fragment(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  return template
}

export function details(path: string, html: string) {
  const template = fragment(html)
  const doc = template.content
  const meta = (name: string) =>
    doc.querySelector<HTMLMetaElement>('meta[name="' + name + '"],meta[property="' + name + '"]')
      ?.content || ''
  const title =
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    path
  const source =
    doc.querySelector<HTMLLinkElement>('link[rel=canonical]')?.getAttribute('href') || meta('og:url')
  const main = doc.querySelector('main, article, #course-content, #main-content') || doc
  main
    .querySelectorAll('script,style,nav,footer,header,noscript,template')
    .forEach((node) => node.remove())
  const text =
    Array.from(main.querySelectorAll('p,h1,h2,h3,h4,li,td,th,dd,figcaption,pre'))
      .map((node) => node.textContent?.trim())
      .filter(Boolean)
      .join(' ') ||
    main.textContent ||
    ''
  return {
    title,
    source: /^https?:\/\//i.test(source) ? source : '',
    description: meta('description') || meta('og:description'),
    institution: meta('og:site_name') || meta('publisher'),
    subject: meta('subject'),
    thumbnail: meta('og:image'),
    text: text.replace(/\s+/g, ' ').trim().slice(0, 500_000),
  }
}

export async function courseDocument(
  html: string,
  course: Course,
  page: Location,
  nonce: string,
  sepia: boolean,
  position: number,
) {
  const { parse, serialize } = await import('parse5')
  const root = parse(html).childNodes.find((node) => node.nodeName === 'html')
  const htmlNode = root && 'attrs' in root ? root : undefined
  const parts = htmlNode?.childNodes || []
  const body = parts.find((node) => node.nodeName === 'body')
  const head = parts.find((node) => node.nodeName === 'head')
  const attributes = (node?: typeof htmlNode) => {
    const element = document.createElement('div')
    for (const attr of node?.attrs || []) {
      if (['class', 'id', 'lang', 'dir'].includes(attr.name)) element.setAttribute(attr.name, attr.value)
    }
    return element.outerHTML.slice(4, -7)
  }
  const template = fragment(
    (head && 'childNodes' in head ? serialize(head) : '') +
      (body && 'childNodes' in body ? serialize(body) : html),
  )
  const doc = template.content
  if (/math\/tex|\\[(\[]|\$\$/.test(html)) (await import('./math')).renderMath(doc)
  const resolve = resolver(course)
  const baseRef = doc.querySelector('base[href]')?.getAttribute('href')
  const baseFile = baseRef ? resolve(baseRef, page.path).path || page.path : page.path
  const includesAsset = /^(image\/|font\/|audio\/|video\/|text\/(css|vtt)$)/
  const paths = new Map<string, number>()
  const pending: string[] = []
  const localAsset = (ref: string, from: string) => {
    const result = resolve(ref, from)
    if (!result.path || !includesAsset.test(typeOf(result.path))) return ''
    if (!paths.has(result.path)) {
      if (pending.length >= 2000) return ''
      paths.set(result.path, pending.length)
      pending.push(result.path)
    }
    return 'course-asset:' + paths.get(result.path) + (result.hash || '')
  }
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "script-src 'nonce-" + nonce + "'",
    "style-src 'unsafe-inline' blob:",
    'img-src data: blob:',
    'font-src data: blob:',
    'media-src blob:',
  ].join('; ')
  doc
    .querySelectorAll(
      'script,meta,base,object,embed,portal,applet,template,noscript,animate,animateMotion,animateTransform,set,foreignObject',
    )
    .forEach((node) => node.remove())
  doc.querySelectorAll('iframe,frame').forEach((node) => {
    if (/googletagmanager/.test(node.getAttribute('src') || '')) {
      node.remove()
      return
    }
    const note = document.createElement('p')
    note.textContent = 'Embedded media is unavailable offline.'
    const src = node.getAttribute('src')
    if (src) {
      const link = document.createElement('a')
      link.setAttribute('href', src)
      link.textContent = ' View resource'
      note.append(link)
    }
    node.replaceWith(note)
  })
  doc.querySelectorAll('.youtube-container video, video[data-youtube]').forEach((node) => {
    const note = document.createElement('p')
    note.textContent = 'This streaming video requires internet access.'
    const transcript = node.getAttribute('data-transcriptlink')
    if (transcript) {
      const link = document.createElement('a')
      link.setAttribute('href', transcript)
      link.textContent = ' Open the included transcript'
      note.append(link)
    }
    node.replaceWith(note)
  })
  doc.querySelectorAll('*').forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      if (
        /^on|^data-oc-/i.test(attr.name) ||
        [
          'srcdoc',
          'nonce',
          'ping',
          'target',
          'action',
          'formaction',
          'imagesrcset',
          'autofocus',
          'download',
          'integrity',
          'data-course-link',
        ].includes(attr.name)
      )
        node.removeAttribute(attr.name)
    }
    if (node.localName === 'link' && node.getAttribute('rel')?.toLowerCase() !== 'stylesheet') {
      node.remove()
      return
    }
    if (node.localName === 'form') node.removeAttribute('method')
    const style = node.getAttribute('style')
    if (style) {
      node.removeAttribute('style')
      node.setAttribute(
        'data-oc-style',
        cssLinks(style, (address) => localAsset(address, baseFile)),
      )
    }
    if (node.localName === 'style') {
      node.setAttribute('data-oc-style-block', node.getAttribute('media') || '')
      node.setAttribute('media', 'not all')
      node.textContent = cssLinks(node.textContent || '', (address) => localAsset(address, baseFile))
    }
    const srcset = node.getAttribute('srcset')
    if (srcset) {
      node.removeAttribute('srcset')
      const sources = srcset.split(',').flatMap((source) => {
        const [address, descriptor] = source.trim().split(/\s+/, 2)
        const asset = address && localAsset(address, baseFile)
        return asset ? [asset + (descriptor ? ' ' + descriptor : '')] : []
      })
      if (sources.length) node.setAttribute('data-oc-srcset', sources.join(', '))
    }
    for (const attribute of ['href', 'src', 'poster', 'background', 'xlink:href']) {
      const raw = node.getAttribute(attribute)
      if (!raw) continue
      const isLink = (node.localName === 'a' || node.localName === 'area') && attribute.endsWith('href')
      if (!isLink && (raw.startsWith('#') || /^data:image\/(png|gif|jpeg|webp|svg\+xml);/i.test(raw)))
        continue
      const result = resolve(raw, isLink && raw.startsWith('#') ? page.path : baseFile)
      node.removeAttribute(attribute)
      if (isLink) {
        node.setAttribute('href', '#')
        node.setAttribute(
          'data-course-link',
          JSON.stringify(result.path || result.external ? result : { missing: raw }),
        )
      } else {
        const asset = localAsset(raw, baseFile)
        if (asset) node.setAttribute('data-oc-' + attribute.replace(':', '-'), asset)
        else if (node.localName === 'img' && !node.hasAttribute('data-oc-srcset')) {
          node.setAttribute('alt', (node.getAttribute('alt') || 'Image') + ' (not included)')
        }
      }
    }
  })
  const assets: (Blob | string | null)[] = []
  // The queue grows as CSS references reveal imports, fonts, and images.
  for (const path of pending) {
    const file = await getResource(course.id, path)
    const blob = file?.blob
    if (blob?.type === 'text/css') {
      assets.push(
        blob.size > 12 * 1024 ** 2
          ? null
          : cssLinks(await blob.text(), (address) => localAsset(address, path)),
      )
    } else assets.push(blob || null)
  }
  const bridge =
    'const nonce=' +
    JSON.stringify(nonce) +
    ';const anchor=' +
    JSON.stringify(page.hash.slice(1)).replaceAll('<', '\\u003c') +
    ';const position=' +
    Math.max(0, Number(position) || 0) +
    ';\n' +
    readerBridge
  const readerStyle = sepia
    ? '<style>html,body{background:#f4ecda !important}html{color-scheme:light}</style>'
    : ''
  const markup =
    '<!doctype html><html' +
    attributes(htmlNode) +
    '><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '">' +
    readerStyle +
    '</head><body' +
    attributes(body && 'attrs' in body ? body : undefined) +
    '>' +
    template.innerHTML +
    '<script nonce="' +
    nonce +
    '">' +
    bridge +
    '</script></body></html>'
  return { markup, assets }
}
