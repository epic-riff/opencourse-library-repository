import { BlobReader, BlobWriter, ZipReader, configure, type FileEntry } from '@zip.js/zip.js'
import { details } from './content'
import type { Course } from './model'
import { archivePath, entryPoint, resolver, typeOf } from './paths'
import { db, putResource, removeCourse } from './storage'

configure({ maxWorkers: 2, useWebWorkers: false })

export const MAX_EXPANDED = 8 * 1024 ** 3
const MAX_FILE = 1024 ** 3
const MAX_HTML = 12 * 1024 ** 2
const MAX_FILES = 60_000

export async function readZip<T>(blob: Blob, job: (files: Map<string, FileEntry>) => Promise<T>) {
  const zip = new ZipReader(new BlobReader(blob))
  try {
    const files = new Map<string, FileEntry>()
    let bytes = 0
    const entries = await zip.getEntries().catch(() => {
      throw new Error('This file is not a valid ZIP archive.')
    })
    for (const entry of entries) {
      if (entry.directory) continue
      const path = archivePath(entry.filename)
      if (!path || path.startsWith('__MACOSX/') || path.endsWith('/.DS_Store') || path === '.DS_Store')
        continue
      if (entry.encrypted) throw new Error('Password-protected ZIPs are unsupported.')
      if (files.has(path)) throw new Error('Duplicate file in ZIP: ' + path)
      bytes += entry.uncompressedSize
      if (files.size >= MAX_FILES || bytes > MAX_EXPANDED || entry.uncompressedSize > MAX_FILE) {
        throw new Error('The ZIP exceeds the import size limits.')
      }
      files.set(path, entry)
    }
    if (!files.size) throw new Error('The ZIP is empty.')
    return await job(files)
  } finally {
    await zip.close()
  }
}

export async function entryBlob(entry: FileEntry, path = entry.filename) {
  return entry.getData(new BlobWriter(typeOf(path)), { checkSignature: true })
}

type DuplicateChoice = 'keep' | 'replace' | 'cancel'
type Report = (message: string, percent: number) => void

export function importCourse(
  file: File,
  report: Report,
  duplicate: (course: Course) => Promise<DuplicateChoice>,
) {
  return readZip(file, async (files) => {
    const paths = [...files.keys()]
    const entry = entryPoint(paths)
    if (!entry) throw new Error('No HTML page was found in the ZIP.')
    if (files.get(entry)!.uncompressedSize > MAX_HTML)
      throw new Error('The home page is too large to open.')
    const home = details(entry, await (await entryBlob(files.get(entry)!)).text())
    const root = entry.slice(0, entry.lastIndexOf('/') + 1)
    const sidecar = files.get(root + 'data.json')
    let metadata: Record<string, unknown> = {}
    if (sidecar && sidecar.uncompressedSize < 2_000_000) {
      try {
        const value = JSON.parse(await (await entryBlob(sidecar)).text())
        if (value && typeof value === 'object') metadata = value
      } catch {
        /* HTML metadata remains available */
      }
    }
    const string = (key: string) => (typeof metadata[key] === 'string' ? (metadata[key] as string) : '')
    const mit =
      Boolean(string('site_uid') && string('course_title')) ||
      home.source.startsWith('https://ocw.mit.edu/')
    const title =
      string('course_title') || (home.title === entry ? file.name.replace(/\.zip$/i, '') : home.title)
    const institution = mit ? 'MIT OpenCourseWare' : home.institution
    const identity =
      string('site_uid') || home.source || [institution, title, file.name].join('|').toLowerCase()
    const existing = (await db.courses.where('identity').equals(identity).toArray()).sort(
      (a, b) => b.imported - a.imported,
    )[0]
    const decision = existing ? await duplicate(existing) : 'keep'
    if (decision === 'cancel') return
    const topics = Array.isArray(metadata.topics)
      ? metadata.topics.flat().filter((item) => typeof item === 'string')
      : []
    const sections = paths
      .filter(
        (path) =>
          path.startsWith(root + 'pages/') &&
          /^pages\/[^/]+\/index\.html?$/i.test(path.slice(root.length)),
      )
      .filter((path) => !/\/(syllabus|calendar|download)\//i.test(path))
    const lectures = paths.filter(
      (path) =>
        path.startsWith(root) &&
        /^(?:video_galleries\/lecture-videos\/[^/]+|resources\/lecture-\d+)\/index\.html?$/i.test(
          path.slice(root.length),
        ),
    )
    const goals = [...sections, ...lectures]
    const course: Course = {
      id: crypto.randomUUID(),
      identity,
      entry,
      source: home.source,
      paths,
      title,
      description: string('course_description') || home.description,
      institution,
      subject: topics.slice(1).join(' · ') || home.subject,
      category: existing?.category || '',
      goals,
      imported: Date.now(),
      bytes: [...files.values()].reduce((sum, item) => sum + item.uncompressedSize, 0),
      filename: file.name,
    }
    course.thumbnail = resolver(course)(string('image_src') || home.thumbnail, entry).path
    await stageFiles(
      course,
      files,
      report,
      (path, blob) => indexContent(path, blob),
      async () => {
        if (decision === 'replace' && existing) {
          const previous = await db.progress.get(existing.id)
          if (previous) {
            const valid = new Set(paths)
            const retain = (values: Record<string, number>) =>
              Object.fromEntries(Object.entries(values).filter(([key]) => valid.has(key)))
            await db.progress.put({
              ...previous,
              course: course.id,
              last: valid.has(previous.last.path)
                ? { ...previous.last, course: course.id }
                : { course: course.id, path: entry, hash: '' },
              visited: retain(previous.visited),
              positions: retain(previous.positions),
              completed: previous.completed.filter((path) => valid.has(path)),
            })
          }
          const bookmarks = await db.bookmarks.where('course').equals(existing.id).toArray()
          await db.bookmarks.bulkPut(
            bookmarks
              .filter((item) => paths.includes(item.path))
              .map((item) => ({ ...item, course: course.id })),
          )
          await removeCourse(existing.id)
        }
      },
    )
    return course
  })
}

export async function indexContent(path: string, blob: Blob) {
  const title = (path.split('/').at(-1) || path).replace(/^[a-f0-9]{32}_/i, '')
  if (blob.type === 'text/html' && blob.size <= MAX_HTML) {
    return details(path, await blob.text())
  }
  if ((blob.type === 'text/plain' || blob.type === 'text/vtt') && blob.size < 1_000_000) {
    return { title, text: await blob.text() }
  }
  return { title, text: '' }
}

export async function stageFiles(
  course: Course,
  files: Map<string, FileEntry>,
  report: Report,
  index: typeof indexContent,
  commit?: () => Promise<void>,
) {
  const available = await navigator.storage?.estimate?.().catch(() => undefined)
  if (available?.quota && course.bytes > available.quota - (available.usage || 0)) {
    throw new DOMException('Device storage is full.', 'QuotaExceededError')
  }
  await db.imports.add({ id: course.id, started: Date.now() })
  try {
    let done = 0
    report('Extracting course files…', 0)
    for (const [path, entry] of files) {
      const blob = await entryBlob(entry, path)
      const { title, text } = await index(path, blob)
      await putResource({ course: course.id, path, blob, title, text })
      done++
      if (done % 8 === 0 || done === files.size)
        report('Extracting ' + path.split('/').at(-1), done / files.size)
    }
    await db.transaction(
      'rw',
      [db.courses, db.files, db.chunks, db.imports, db.progress, db.bookmarks],
      async () => {
        await db.courses.add(course)
        await commit?.()
        await db.imports.delete(course.id)
      },
    )
  } catch (error) {
    await removeCourse(course.id).catch(() => {})
    throw error
  }
}
