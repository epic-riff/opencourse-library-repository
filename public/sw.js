/* global self, caches, indexedDB, Response */
importScripts('./precache.js')

const scope = new URL(self.registration.scope)
const prefix = 'opencourse-shell:' + scope.pathname + ':'
const cacheName = prefix + self.BUILD_VERSION
const coursePrefix = scope.pathname + 'courses/'
const shell = new URL('index.html', scope).href
let database

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(
          self.APP_FILES.map((path) => new Request(new URL(path, scope), { cache: 'reload' })),
        ),
      ),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') event.waitUntil(self.skipWaiting())
  if (event.data === 'verify-cache' && event.ports[0]) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(cacheName)
        const keys = new Set((await cache.keys()).map((request) => request.url))
        event.ports[0].postMessage(self.APP_FILES.every((path) => keys.has(new URL(path, scope).href)))
      })(),
    )
  }
  if (event.data === 'trim-caches') {
    event.waitUntil(
      (async () => {
        const previous = (await caches.keys()).filter(
          (name) => name.startsWith(prefix) && name !== cacheName,
        )
        for (const name of previous.slice(0, -1)) await caches.delete(name)
      })(),
    )
  }
})

function openDB() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('opencourse-library')
      request.onupgradeneeded = () => request.transaction.abort()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close()
          database = undefined
        }
        resolve(request.result)
      }
    }).catch((error) => {
      database = undefined
      throw error
    })
  }
  return database
}

function get(transaction, store, key) {
  return new Promise((resolve, reject) => {
    const request = transaction.objectStore(store).get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function chunkStream(database, item, start, end) {
  const size = item.binary.chunkSize
  let position = start
  return new ReadableStream({
    async pull(controller) {
      if (position >= end) {
        controller.close()
        return
      }
      const part = Math.floor(position / size)
      const chunk = await get(database.transaction('chunks'), 'chunks', [item.course, item.path, part])
      if (!chunk) throw new Error('Missing local course file data.')
      const length = Math.min(chunk.bytes.byteLength - (position % size), end - position)
      controller.enqueue(new Uint8Array(chunk.bytes, position % size, length))
      position += length
    },
  })
}

async function courseFile(request, path) {
  const [id, ...parts] = path.slice(coursePrefix.length).split('/')
  if (!/^[a-f0-9-]{36}$/i.test(id)) return new Response(null, { status: 404 })
  let name
  try {
    const decoded = parts.map(decodeURIComponent)
    if (
      decoded.some((part) => part === '..' || part === '.' || part.includes('/') || part.includes('\\'))
    ) {
      return new Response(null, { status: 404 })
    }
    name = decoded.join('/')
  } catch {
    return new Response(null, { status: 400 })
  }
  let item
  let db
  try {
    db = await openDB()
    const transaction = db.transaction(['courses', 'files'])
    const [course, exact, index] = await Promise.all([
      get(transaction, 'courses', id),
      get(transaction, 'files', [id, name]),
      get(transaction, 'files', [id, name.replace(/\/$/, '') + (name ? '/' : '') + 'index.html']),
    ])
    if (!course) return new Response(null, { status: 404 })
    item = exact || index
  } catch {
    return new Response('Local course storage is unavailable.', { status: 503 })
  }
  if (!item) return new Response('This resource is not included in the course ZIP.', { status: 404 })
  const { blob, binary } = item
  const type = blob?.type ?? binary?.type
  const length = blob?.size ?? binary?.size
  if (length === undefined) return new Response(null, { status: 404 })
  const safe =
    /^(image\/(png|jpe?g|gif|svg\+xml|webp|x-icon|avif)|font\/\w+|audio\/\w+|video\/\w+|text\/(css|vtt)|application\/pdf)$/.test(
      type,
    )
  const headers = new Headers({
    'Content-Type': safe ? type : 'application/octet-stream',
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Accept-Ranges': 'bytes',
  })
  if (!safe || (request.mode === 'navigate' && type !== 'application/pdf')) {
    headers.set('Content-Disposition', 'attachment')
  }
  let start = 0
  let end = length
  let status = 200
  const range = request.headers.get('Range')
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [a, b] = range.slice(6).split('-')
    start = a ? Number(a) : Math.max(0, length - Number(b))
    end = a && b ? Math.min(Number(b) + 1, length) : length
    if ((!a && !b) || start >= end) {
      headers.set('Content-Range', 'bytes */' + length)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + (end - 1) + '/' + length)
    status = 206
  }
  headers.set('Content-Length', String(end - start))
  const body =
    request.method === 'HEAD'
      ? null
      : blob
        ? status === 206
          ? blob.slice(start, end)
          : blob
        : chunkStream(db, item, start, end)
  return new Response(body, { status, headers })
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' && request.method !== 'HEAD') return
  const url = new URL(request.url)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  if (url.pathname.startsWith(coursePrefix)) {
    event.respondWith(courseFile(request, url.pathname))
    return
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      if (
        request.mode === 'navigate' &&
        [scope.pathname, scope.pathname + 'index.html'].includes(url.pathname)
      ) {
        return (await cache.match(shell)) || fetch(request)
      }
      const current = await cache.match(request, { ignoreSearch: true, ignoreVary: true })
      if (current) return current
      // An already-open tab can still request a lazy chunk from the previous build.
      for (const previous of (await caches.keys())
        .filter((name) => name.startsWith(prefix) && name !== cacheName)
        .reverse()) {
        const cached = await (
          await caches.open(previous)
        ).match(request, { ignoreSearch: true, ignoreVary: true })
        if (cached) return cached
      }
      return fetch(request).catch(
        () => new Response('This file is unavailable offline.', { status: 503 }),
      )
    })(),
  )
})
