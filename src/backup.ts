import { BlobReader, BlobWriter, TextWriter, ZipWriter } from '@zip.js/zip.js'
import { db, defaults, getResource } from './storage'
import { indexContent, readZip, stageFiles } from './importer'
import type { Bookmark, Course, Preferences, Progress } from './model'
import type { FileEntry } from '@zip.js/zip.js'
import { archivePath, entryPoint, typeOf } from './paths'

const manifest = 'opencourse-library.json'
const format = 'opencourse-library'
const version = 1
type Kind = 'full' | 'metadata' | 'bookmarks'
interface Backup {
  format: string
  version: number
  kind: Kind
  courses: Course[]
  progress: Progress[]
  bookmarks: Bookmark[]
  settings?: Preferences
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function exportBackup(
  kind: Kind,
  only?: string,
  report?: (message: string, percent: number) => void,
) {
  const courses = (await db.courses.toArray()).filter((item) => !only || item.id === only)
  const ids = new Set(courses.map((item) => item.id))
  const data: Backup = {
    format,
    version,
    kind,
    courses,
    progress:
      kind === 'bookmarks' ? [] : (await db.progress.toArray()).filter((item) => ids.has(item.course)),
    bookmarks: (await db.bookmarks.toArray()).filter((item) => ids.has(item.course)),
    settings:
      kind === 'bookmarks' ? undefined : (await db.settings.get('preferences'))?.value || defaults,
  }
  const zip = new ZipWriter(new BlobWriter('application/zip'))
  await zip.add(manifest, new BlobReader(new Blob([JSON.stringify(data)])))
  if (kind === 'full') {
    const total = courses.reduce((sum, course) => sum + course.paths.length, 0)
    let done = 0
    for (const course of courses) {
      for (const path of course.paths) {
        const item = await getResource(course.id, path)
        if (!item) throw new Error('A course changed during export. Please retry.')
        await zip.add('courses/' + course.id + '/' + path, new BlobReader(item.blob), { level: 0 })
        if (++done % 8 === 0 || done === total) report?.('Writing backup…', done / total)
      }
    }
  }
  download(
    await zip.close(),
    'opencourse-' + (only ? 'course' : kind) + '-' + new Date().toISOString().slice(0, 10) + '.zip',
  )
}

function validCourse(value: Course) {
  return Boolean(
    value &&
    /^[a-f0-9-]{36}$/i.test(value.id) &&
    [
      'identity',
      'title',
      'description',
      'institution',
      'subject',
      'category',
      'source',
      'filename',
      'entry',
    ].every((key) => typeof value[key as keyof Course] === 'string'),
  )
}

function validatedSettings(value?: Preferences): Preferences | undefined {
  if (!value || !Array.isArray(value.categories)) return
  return {
    appearance: ['auto', 'light', 'dark'].includes(value.appearance)
      ? value.appearance
      : defaults.appearance,
    layout: value.layout === 'list' ? 'list' : 'grid',
    reading: value.reading === 'sepia' ? 'sepia' : 'original',
    sort: ['title', 'institution', 'subject', 'imported', 'activity'].includes(value.sort)
      ? value.sort
      : defaults.sort,
    categories: value.categories.filter((category) => typeof category === 'string').slice(0, 1000),
  }
}

export async function restoreBackup(file: File, report: (message: string, percent: number) => void) {
  return readZip(file, async (entries) => {
    const descriptor = entries.get(manifest)
    if (!descriptor || descriptor.uncompressedSize > 25_000_000)
      throw new Error('This ZIP is not a supported library backup.')
    const value: Backup = JSON.parse(
      await descriptor.getData(new TextWriter(), { checkSignature: true }),
    )
    if (
      value?.format !== format ||
      value.version !== version ||
      !['full', 'metadata', 'bookmarks'].includes(value.kind) ||
      ![value.courses, value.progress, value.bookmarks].every(Array.isArray) ||
      !value.courses.every(validCourse)
    ) {
      throw new Error('This ZIP is not a supported library backup.')
    }
    let restored = 0
    let skipped = 0
    const pending = new Map<string, Map<string, FileEntry>>()
    if (value.kind === 'full') {
      for (const key of entries.keys()) {
        const match = /^courses\/([^/]+)\/(.+)$/.exec(key)
        if (!match) continue
        const [, id, path] = match
        const group = pending.get(id) || new Map()
        group.set(archivePath(path), entries.get(key)!)
        pending.set(id, group)
      }
      for (const saved of value.courses) {
        const group = pending.get(saved.id)
        if (!group || !group.has(saved.entry) || !entryPoint([...group.keys()]))
          throw new Error('The backup is missing course files.')
      }
    }
    const used = new Set<string>()
    for (const saved of value.courses) {
      const candidates = await db.courses.where('identity').equals(saved.identity).toArray()
      let course =
        candidates.find((item) => item.id === saved.id && !used.has(item.id)) ||
        candidates.find((item) => !used.has(item.id))
      if (!course && value.kind === 'full') {
        const group = pending.get(saved.id)!
        course = {
          ...saved,
          id: (await db.courses.get(saved.id)) ? crypto.randomUUID() : saved.id,
          paths: [...group.keys()],
          goals: Array.isArray(saved.goals) ? saved.goals.filter((path) => group.has(path)) : [],
          thumbnail:
            saved.thumbnail && group.has(saved.thumbnail) && typeOf(saved.thumbnail).startsWith('image/')
              ? saved.thumbnail
              : undefined,
          bytes: [...group.values()].reduce((sum, entry) => sum + entry.uncompressedSize, 0),
          imported: Number(saved.imported) || Date.now(),
        }
        await stageFiles(course, group, report, indexContent)
      }
      if (!course) {
        skipped++
        continue
      }
      const id = course.id
      used.add(id)
      const paths = new Set(course.paths)
      const progress = value.progress.find((item) => item && item.course === saved.id)
      const validLocation = (item: Bookmark | Progress['last']) =>
        item &&
        paths.has(item.path) &&
        typeof item.hash === 'string' &&
        (!item.query || typeof item.query === 'string')
      await db.transaction('rw', db.courses, db.progress, db.bookmarks, async () => {
        if (value.kind !== 'bookmarks') {
          await db.courses.update(id, {
            title: saved.title,
            description: saved.description,
            institution: saved.institution,
            subject: saved.subject,
            category: saved.category,
          })
        }
        if (progress && validLocation(progress.last)) {
          const previous = await db.progress.get(id)
          const scores = (record: Record<string, number>) =>
            Object.fromEntries(
              Object.entries(record || {}).filter(
                ([path, number]) => paths.has(path) && Number.isFinite(number),
              ),
            )
          const isNewer = !previous || Number(progress.activity) > previous.activity
          await db.progress.put({
            course: id,
            last: isNewer ? { ...progress.last, course: id } : previous.last,
            activity: Math.max(Number(progress.activity) || 0, previous?.activity || 0),
            visited: { ...previous?.visited, ...scores(progress.visited) },
            completed: [
              ...new Set([
                ...(previous?.completed || []),
                ...(Array.isArray(progress.completed)
                  ? progress.completed.filter((path) => paths.has(path))
                  : []),
              ]),
            ],
            positions: isNewer
              ? { ...previous?.positions, ...scores(progress.positions) }
              : { ...scores(progress.positions), ...previous.positions },
          })
        }
        for (const item of value.bookmarks) {
          if (
            item?.course !== saved.id ||
            !validLocation(item) ||
            typeof item.title !== 'string' ||
            typeof item.notes !== 'string' ||
            typeof item.id !== 'string'
          )
            continue
          const previous = await db.bookmarks.get(item.id)
          const bookmarkId = previous && previous.course !== id ? crypto.randomUUID() : item.id
          await db.bookmarks.put({ ...item, id: bookmarkId, course: id })
        }
      })
      restored++
    }
    const settings = validatedSettings(value.settings)
    if (settings && value.kind !== 'bookmarks')
      await db.settings.put({ key: 'preferences', value: settings })
    return { restored, skipped }
  })
}

export async function exportCourse(course: Course, report: (message: string, percent: number) => void) {
  return exportBackup('full', course.id, report)
}
