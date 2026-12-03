import MiniSearch from 'minisearch'
import { db, searchIndexKey, type SearchIndexRecord } from './storage'
import { typeOf } from './paths'

interface Item {
  id: string
  course: string
  path: string
  hash: string
  query?: string
  title: string
  text: string
  filename: string
  subject: string
  institution: string
  type: string
}

const options = {
  fields: ['title', 'text', 'filename', 'subject', 'institution'],
  storeFields: ['course', 'path', 'hash', 'query', 'title', 'text', 'subject', 'type'],
}
let index = new MiniSearch<Item>(options)
let generation = -1
let epoch: string | undefined

async function refresh(revision: number, saved: SearchIndexRecord | undefined) {
  if (saved?.json) {
    try {
      index = await MiniSearch.loadJSONAsync<Item>(saved.json, options)
      generation = revision
      epoch = saved.epoch
      return
    } catch {
      /* Rebuild if this version cannot read the derived index. */
    }
  }
  const fresh = new MiniSearch<Item>(options)
  let indexedCharacters = 0
  const courses = await db.courses.toArray()
  for (const course of courses) {
    const shared = {
      course: course.id,
      hash: '',
      subject: course.subject,
      institution: course.institution,
    }
    fresh.add({
      ...shared,
      id: 'course:' + course.id,
      path: course.entry,
      type: 'Course',
      title: course.title,
      text: course.description,
      filename: course.filename,
    })
    let offset = 0
    for (;;) {
      const items = await db.files.where('course').equals(course.id).offset(offset).limit(120).toArray()
      if (!items.length) break
      for (const file of items) {
        const mime = typeOf(file.path)
        if (!file.text && /\/(static_shared|node_modules)\//.test('/' + file.path)) continue
        const type = mime === 'text/html' ? 'Page' : mime === 'application/pdf' ? 'PDF' : 'Resource'
        const text = file.text.slice(0, 250_000)
        indexedCharacters += text.length
        fresh.add({
          ...shared,
          id: course.id + ':' + file.path,
          path: file.path,
          type,
          title: file.title,
          text,
          filename: file.path.split('/').at(-1) || file.path,
        })
      }
      offset += items.length
    }
  }
  for (const bookmark of await db.bookmarks.toArray()) {
    const course = courses.find((item) => item.id === bookmark.course)
    if (!course) continue
    fresh.add({
      ...bookmark,
      id: 'bookmark:' + bookmark.id,
      text: bookmark.notes,
      type: 'Bookmark',
      filename: '',
      institution: course.institution,
      subject: course.subject,
    })
  }
  index = fresh
  generation = revision
  epoch = saved?.epoch
  if (indexedCharacters <= 5_000_000 && fresh.documentCount <= 5000) {
    // This is a derived cache. If quota is low, keep the index in memory.
    await db
      .transaction('rw', db.indexes, async () => {
        if ((await db.indexes.get(searchIndexKey))?.epoch !== epoch) return
        const current = epoch || 'initial'
        await db.indexes.put({ key: searchIndexKey, epoch: current, json: JSON.stringify(index) })
        epoch = current
      })
      .catch(() => {})
  }
}

type Request = {
  revision: number
  serial: number
  query: string
  course: string
  subject: string
  type: string
}
let queue = Promise.resolve()
self.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data
  queue = queue
    .then(async () => {
      const saved = await db.indexes.get(searchIndexKey)
      if (generation !== request.revision || saved?.epoch !== epoch)
        await refresh(request.revision, saved)
      const matches = index
        .search(request.query, {
          boost: { title: 4, filename: 2, subject: 2 },
          prefix: true,
          combineWith: 'AND',
          filter: (item) =>
            (!request.course || request.course === item.course) &&
            (!request.type || request.type === item.type) &&
            (!request.subject || request.subject === item.subject),
        })
        .slice(0, 100)
        .map((item) => {
          const text = String(item.text)
          const hit =
            item.queryTerms
              .map((term) => text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()))
              .filter((i) => i >= 0)
              .sort((a, b) => a - b)[0] || 0
          const start = Math.max(0, hit - 55)
          const end = start + 210
          return {
            course: item.course,
            path: item.path,
            hash: item.hash,
            query: item.query,
            title: item.title,
            type: item.type,
            excerpt: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
          }
        })
      self.postMessage({ serial: request.serial, matches })
    })
    .catch(() =>
      self.postMessage({ serial: request.serial, error: 'Search is temporarily unavailable.' }),
    )
}
