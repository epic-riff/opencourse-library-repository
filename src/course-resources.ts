import type { Course } from './model'
import { resolver, typeOf } from './paths'
import { db, getResource } from './storage'

export const groups = [
  'Course information',
  'Lectures & notes',
  'Readings',
  'Assignments',
  'Exams',
  'Videos & audio',
  'Transcripts',
  'Images',
  'Other pages',
  'Other files',
] as const
export type Group = (typeof groups)[number]
export type CourseResource = { path: string; title: string; group: Group; format: string }

const basename = (path: string) => path.split('/').at(-1) || path
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function groupOf(label: string, format: string): Group {
  if (format === 'Image') return 'Images'
  if (/transcript|captions?/.test(label) || format === 'Captions') return 'Transcripts'
  if (/video|audio/.test(label) || format === 'Video' || format === 'Audio') return 'Videos & audio'
  if (/exam|quiz|midterm|final[-_ ]exam/.test(label)) return 'Exams'
  if (/assignment|problem[-_ ]?set|homework|practice|exercise|[_/-]ps\d/.test(label))
    return 'Assignments'
  if (/reading|bibliograph/.test(label)) return 'Readings'
  if (/lectur|lesson|notes|[_/-]lec\d/.test(label)) return 'Lectures & notes'
  if (/syllabus|calendar|schedule|instructor|course[-_ ]info/.test(label)) return 'Course information'
  return format === 'Page' ? 'Other pages' : 'Other files'
}

export async function courseResources(course: Course): Promise<CourseResource[]> {
  const results = new Map<string, CourseResource>()
  const filesByName = new Map(course.paths.map((path) => [basename(path), path]))
  const resolve = resolver(course)
  const originalPath = (ref: unknown, from: string) =>
    typeof ref === 'string' ? resolve(ref, from).path || filesByName.get(basename(ref)) : undefined

  for (const path of course.paths) {
    const type = typeOf(path)
    if (
      path === course.entry ||
      path === course.thumbnail ||
      /(^|\/)(static_shared|__MACOSX)\//i.test(path) ||
      /(^|\/)(download|external-resources)\/index\.html?$/i.test(path) ||
      /\.(css|m?js|json|woff2?|ttf|map|ico)$/i.test(path)
    )
      continue
    const format =
      type === 'text/html'
        ? 'Page'
        : type === 'application/pdf'
          ? 'PDF'
          : type.startsWith('video/')
            ? 'Video'
            : type.startsWith('audio/')
              ? 'Audio'
              : type.startsWith('image/')
                ? 'Image'
                : /\.(vtt|srt)$/i.test(path)
                  ? 'Captions'
                  : path.split('.').at(-1)?.toUpperCase() || 'File'
    const parts = path.split('/')
    const title =
      format === 'Page' && /^index\.html?$/i.test(basename(path))
        ? (parts.at(-2) || 'Page').replace(/[-_]+/g, ' ')
        : basename(path).replace(/^[a-f0-9]{32}_/i, '')
    results.set(path, { title, path, format, group: groupOf(path.toLowerCase(), format) })
  }

  const htmlKeys = [...results.values()]
    .filter((item) => item.format === 'Page')
    .map((item) => item.path)
  for (let start = 0; start < htmlKeys.length; start += 50) {
    const pages = await db.files.bulkGet(
      htmlKeys.slice(start, start + 50).map((path) => [course.id, path]),
    )
    for (const page of pages) {
      const item = page && results.get(page.path)
      if (!page || !item || !page.title || page.title === page.path) continue
      item.title = page.title
      item.group = groupOf((page.title + ' ' + page.path).toLowerCase(), item.format)
    }
  }

  const metadata = course.paths.filter((path) =>
    /(?:^|\/)(resources|pages)\/.+\/data\.json$/i.test(path),
  )
  for (let start = 0; start < metadata.length; start += 16) {
    await Promise.all(
      metadata.slice(start, start + 16).map(async (path) => {
        const file = await getResource(course.id, path)
        if (!file || file.blob.size > 512_000) return
        let data
        try {
          data = JSON.parse(await file.blob.text())
        } catch {
          return
        }
        if (!data || typeof data.title !== 'string' || !data.title.trim()) return
        const label = [
          data.parent_title,
          ...(Array.isArray(data.learning_resource_types) ? data.learning_resource_types : []),
        ]
          .filter((value) => typeof value === 'string')
          .join(' ')
          .toLowerCase()
        const page = results.get(path.replace(/data\.json$/, 'index.html'))
        const resourcePath = originalPath(data.file, path)
        const resource = resourcePath && results.get(resourcePath)
        const item = resource || page
        if (item) {
          item.title = data.title.trim()
          if (!resource && data.resourcetype === 'Video') item.format = 'Video page'
          item.group = groupOf([label, item.path, item.title].join(' ').toLowerCase(), item.format)
        }
        if (resource && page && data.content_type === 'resource') results.delete(page.path)
        const transcripts = data.video_files?.video_transcript_resources
        if (!Array.isArray(transcripts)) return
        for (const transcript of transcripts) {
          const target = originalPath(transcript?.file, path)
          const entry = target && results.get(target)
          if (!entry) continue
          entry.title = data.title.trim() + ' — transcript'
          entry.group = 'Transcripts'
        }
      }),
    )
  }
  return [...results.values()].sort(
    (a, b) => collator.compare(a.title, b.title) || collator.compare(a.path, b.path),
  )
}
