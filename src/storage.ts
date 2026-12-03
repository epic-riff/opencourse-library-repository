import Dexie, { type Table } from 'dexie'
import type { Bookmark, Course, Preferences, Progress, Resource } from './model'

export const defaults: Preferences = {
  appearance: 'auto',
  layout: 'grid',
  reading: 'original',
  sort: 'title',
  categories: [],
}

export type SearchIndexRecord = { key: string; epoch: string; json?: string }

type StoredResource = Omit<Resource, 'blob'> & {
  blob?: Blob
  binary?: { type: string; size: number; chunkSize: number }
}
type Chunk = { course: string; path: string; part: number; bytes: ArrayBuffer }

class LibraryStore extends Dexie {
  courses!: Table<Course, string>
  files!: Table<StoredResource, [string, string]>
  chunks!: Table<Chunk, [string, string, number]>
  progress!: Table<Progress, string>
  bookmarks!: Table<Bookmark, string>
  settings!: Table<{ key: string; value: Preferences }, string>
  imports!: Table<{ id: string; started: number }, string>
  indexes!: Table<SearchIndexRecord, string>

  constructor() {
    super('opencourse-library')
    this.version(1).stores({
      courses: 'id,identity',
      files: '[course+path],course',
      progress: 'course',
      bookmarks: 'id,course',
      settings: 'key',
      imports: 'id',
    })
    this.version(2).stores({ indexes: 'key' })
    this.version(3).stores({ chunks: '[course+path+part],course' })
  }
}

export const db = new LibraryStore()
export const searchIndexKey = 'library-search-v1'

export async function invalidateSearch() {
  await db.indexes.put({ key: searchIndexKey, epoch: crypto.randomUUID() })
}

const chunkSize = 4 * 1024 * 1024
let useChunks = false

export async function putResource(resource: Resource) {
  if (!useChunks) {
    try {
      await db.files.add(resource)
      return
    } catch (error) {
      // Some WebKit stores reject Blob records even while array buffers are writable.
      if (!(error instanceof Error) || !/preparing Blob\/File|could not be cloned/i.test(error.message))
        throw error
      useChunks = true
    }
  }
  const { blob, ...fields } = resource
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const bytes = await blob.slice(offset, offset + chunkSize).arrayBuffer()
    await db.chunks.add({ course: fields.course, path: fields.path, part: offset / chunkSize, bytes })
  }
  await db.files.add({ ...fields, binary: { type: blob.type, size: blob.size, chunkSize } })
}

export async function getResource(course: string, path: string): Promise<Resource | undefined> {
  const item = await db.files.get([course, path])
  if (!item) return
  if (item.blob) return { ...item, blob: item.blob }
  if (!item.binary) return
  const { type, size, chunkSize } = item.binary
  const parts: Blob[] = []
  for (let part = 0; part < Math.ceil(size / chunkSize); part++) {
    const chunk = await db.chunks.get([course, path, part])
    if (!chunk)
      throw new Error(
        'A course file is incomplete. Restore it from a backup or import the original ZIP.',
      )
    parts.push(new Blob([chunk.bytes]))
  }
  return { ...item, blob: new Blob(parts, { type }) }
}

export function removeCourse(id: string) {
  return db.transaction(
    'rw',
    [db.courses, db.files, db.chunks, db.progress, db.bookmarks, db.imports],
    async () => {
      await db.courses.delete(id)
      await db.files.where('course').equals(id).delete()
      await db.chunks.where('course').equals(id).delete()
      await db.progress.delete(id)
      await db.bookmarks.where('course').equals(id).delete()
      await db.imports.delete(id)
    },
  )
}

export function editProgress(course: string, update: (current?: Progress) => Progress | undefined) {
  return db.transaction('rw', db.courses, db.progress, async () => {
    if (!(await db.courses.get(course))) return
    const next = update(await db.progress.get(course))
    if (next) await db.progress.put(next)
  })
}

export async function cleanImports() {
  const stale = (await db.imports.toArray()).filter((item) => Date.now() - item.started > 24 * 3600_000)
  for (const item of stale) await removeCourse(item.id)
}

export function storageError(error: unknown) {
  if (error instanceof Error && (error.name === 'QuotaExceededError' || /quota/i.test(error.message))) {
    return 'Device storage is full. Free space or remove a course before retrying.'
  }
  return error instanceof Error ? error.message : String(error)
}
