import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { db, getResource } from './storage'

export async function loadPDF(blob: Blob) {
  const pdf = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as typeof import('pdfjs-dist')
  pdf.GlobalWorkerOptions.workerSrc = pdfWorker
  return {
    task: pdf.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      disableAutoFetch: true,
      useSystemFonts: true,
    }),
  }
}

export async function indexPDFs(course: string) {
  let changed = false
  const paths = (await db.courses.get(course))?.paths.filter((path) => /\.pdf$/i.test(path)) || []
  for (const path of paths) {
    const key: [string, string] = [course, path]
    const stored = await db.files.get(key)
    if (
      !stored ||
      stored.pdfIndexed ||
      stored.text ||
      (stored.blob?.size ?? stored.binary?.size ?? Infinity) > 40 * 1024 ** 2
    )
      continue
    const item = await getResource(course, path)
    if (!item) continue
    try {
      const { task } = await loadPDF(item.blob)
      let text = ''
      try {
        const pdf = await task.promise
        for (let n = 1; n <= pdf.numPages && text.length < 250_000; n++) {
          const page = await pdf.getPage(n)
          const content = await page.getTextContent()
          text += content.items.map((part) => ('str' in part ? part.str : '')).join(' ') + ' '
          page.cleanup()
        }
      } finally {
        await task.destroy()
      }
      await db.files.update(key, { text: text.trim(), pdfIndexed: true })
      changed ||= Boolean(text.trim())
    } catch {
      // Encrypted and invalid PDFs stay searchable by filename.
      await db.files.update(key, { pdfIndexed: true })
    }
  }
  return changed
}
