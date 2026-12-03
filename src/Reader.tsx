import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  House,
  List,
  Maximize,
  Minimize,
  PanelTopClose,
  PanelTopOpen,
} from 'lucide-react'
import type { Course, Location, Resource } from './model'
import { courseDocument } from './content'
import { resourceURL, parseURL } from './paths'
import { getResource } from './storage'
import { download } from './backup'
import { loadPDF } from './pdf'
import type { PDFDocumentProxy } from 'pdfjs-dist'

function PDF({
  file,
  onPosition,
  position,
}: {
  file: Resource
  onPosition: (value: number) => void
  position: number
}) {
  const [document, setDocument] = useState<PDFDocumentProxy>()
  const [number, setNumber] = useState(Math.max(1, Math.round(position) || 1))
  const [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(750)
  useEffect(() => {
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width || 750))
    if (area.current) observer.observe(area.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let current = true
    const loading = loadPDF(file.blob)
    void loading
      .then(({ task }) => task.promise)
      .then((pdf) => {
        if (current) setDocument(pdf)
      })
      .catch(() => {
        if (current) setError('This PDF could not be rendered. It can still be saved to Files.')
      })
    return () => {
      current = false
      void loading.then(({ task }) => task.destroy()).catch(() => {})
    }
  }, [file])
  useEffect(() => {
    if (!document) return
    const pageNumber = Math.min(number, document.numPages)
    onPosition(pageNumber)
    let current = true
    let job: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined
    void document
      .getPage(pageNumber)
      .then((page) => {
        const node = canvas.current
        if (!current || !node) return
        const base = page.getViewport({ scale: 1 })
        const displayWidth = Math.min(1000, width - 20)
        const scale = Math.max(0.1, displayWidth / base.width)
        const ratio = Math.min(2, devicePixelRatio || 1)
        const viewport = page.getViewport({ scale: scale * ratio })
        node.width = Math.floor(viewport.width)
        node.height = Math.floor(viewport.height)
        node.style.width = Math.floor(viewport.width / ratio) + 'px'
        job = page.render({ canvas: node, viewport })
        return job.promise
      })
      .catch(() => {
        if (current) setError('This page could not be rendered.')
      })
    return () => {
      current = false
      job?.cancel()
    }
  }, [document, number, onPosition, width])
  const count = document?.numPages || 0
  const visible = Math.min(number, count || 1)
  return (
    <div className="pdf-area" ref={area}>
      <div className="pdf-toolbar">
        <button
          className="icon-button"
          aria-label="Previous PDF page"
          disabled={visible <= 1}
          onClick={() => setNumber(visible - 1)}
        >
          <ChevronLeft />
        </button>
        <span>{count ? 'Page ' + visible + ' of ' + count : 'Loading PDF…'}</span>
        <button
          className="icon-button"
          aria-label="Next PDF page"
          disabled={visible >= count}
          onClick={() => setNumber(visible + 1)}
        >
          <ChevronRight />
        </button>
        <button onClick={() => download(file.blob, file.path.split('/').at(-1) || 'document.pdf')}>
          <Download size={16} /> Save PDF
        </button>
      </div>
      {error && <p role="status">{error}</p>}
      <canvas ref={canvas} aria-label={file.title + ', page ' + visible} />
    </div>
  )
}

type Props = {
  course: Course
  page: Location
  reading: string
  position: number
  completed: boolean
  canBack: boolean
  canForward: boolean
  onClose: () => void
  onBrowse: () => void
  onGo: (page: Location) => void
  onHistory: (offset: number) => void
  onBookmark: (title: string) => void
  onComplete: () => void
  onPosition: (value: number) => void
}
type Link = { path?: string; hash?: string; query?: string; external?: string; missing?: string }

export function Reader(props: Props) {
  const { course, page, reading, position, onPosition } = props
  const [file, setFile] = useState<Resource>()
  const [content, setContent] = useState<Awaited<ReturnType<typeof courseDocument>>>()
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<Link>()
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [nonce] = useState(() => crypto.randomUUID())
  const frame = useRef<HTMLIFrameElement>(null)
  const initial = useRef(position)
  useEffect(() => {
    let current = true
    setLoading(true)
    void getResource(course.id, page.path)
      .then(async (item) => {
        if (!current) return
        setFile(item)
        setLoading(false)
        if (item?.blob.type === 'text/html') {
          if (item.blob.size > 12 * 1024 ** 2) return
          const next = await courseDocument(
            await item.blob.text(),
            course,
            page,
            nonce,
            reading === 'sepia',
            initial.current,
          )
          if (current) setContent(next)
        } else if (item?.blob.type === 'text/plain' && item.blob.size <= 1_000_000) {
          const content = await item.blob.text()
          if (current) setText(content)
        }
      })
      .catch(() => {
        if (current) {
          setFile(undefined)
          setLoading(false)
        }
      })
    return () => {
      current = false
    }
  }, [course, page, nonce, reading])
  useLayoutEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || event.data?.nonce !== nonce)
        return
      const { kind, value } = event.data
      if (kind === 'request-assets' && content) {
        frame.current.contentWindow?.postMessage({ nonce, kind: 'assets', value: content.assets }, '*')
      }
      if (kind === 'scroll' && typeof value === 'number' && Number.isFinite(value))
        onPosition(Math.max(0, value))
      if (kind === 'link' && value && typeof value === 'object') {
        if (typeof value.path === 'string' && course.paths.includes(value.path)) {
          props.onGo({
            course: course.id,
            path: value.path,
            hash: typeof value.hash === 'string' ? value.hash : '',
            query: typeof value.query === 'string' ? value.query : '',
          })
        } else setNotice(value)
      }
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [props, course, nonce, onPosition, content])
  const type = file?.blob.type || ''
  const url = resourceURL(course.id, page.path)
  const external = notice?.external ? parseURL(notice.external) : null
  return (
    <section className={expanded ? 'reader expanded' : 'reader'} aria-label="Course reader">
      <div className="reader-top">
        <button onClick={props.onClose}>
          <ArrowLeft size={17} /> Library
        </button>
        <div>
          <strong>{course.title}</strong>
          <span>{file?.title || page.path}</span>
        </div>
        <button
          className="icon-button"
          title={expanded ? 'Exit full screen' : 'Full screen'}
          aria-label={expanded ? 'Exit full screen' : 'Full screen'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize /> : <Maximize />}
        </button>
        <button
          className="icon-button"
          aria-label={collapsed ? 'Show reader controls' : 'Hide reader controls'}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <PanelTopOpen /> : <PanelTopClose />}
        </button>
      </div>
      {!collapsed && (
        <div className="reader-actions">
          <button
            className="icon-button"
            aria-label="Back"
            disabled={!props.canBack}
            onClick={() => props.onHistory(-1)}
          >
            <ChevronLeft />
          </button>
          <button
            className="icon-button"
            aria-label="Forward"
            disabled={!props.canForward}
            onClick={() => props.onHistory(1)}
          >
            <ArrowRight />
          </button>
          <button onClick={props.onBrowse}>
            <List size={17} /> Resources
          </button>
          <button onClick={() => props.onGo({ course: course.id, path: course.entry, hash: '' })}>
            <House size={16} /> Course home
          </button>
          <button onClick={() => props.onBookmark(file?.title || page.path)}>
            <Bookmark size={16} /> Bookmark
          </button>
          <button aria-pressed={props.completed} onClick={props.onComplete}>
            <Check size={16} /> {props.completed ? 'Completed' : 'Mark complete'}
          </button>
        </div>
      )}
      {notice && (
        <div className="reader-notice" role="status">
          <span>
            {notice.missing || !external
              ? 'This resource is not included in the course ZIP.'
              : 'This link opens a website that requires internet access.'}
          </span>
          {external && ['http:', 'https:'].includes(external.protocol) && (
            <a className="button" href={external.href} target="_blank" rel="noopener noreferrer">
              Open website
            </a>
          )}
          <button onClick={() => setNotice(undefined)}>Dismiss</button>
        </div>
      )}
      <div className="reader-body">
        {loading && <p role="status">Opening resource…</p>}
        {!loading && !file && <p role="status">This resource is not included in the course ZIP.</p>}
        {file &&
          type === 'text/html' &&
          (content ? (
            <iframe
              ref={frame}
              title={file.title}
              sandbox="allow-scripts"
              srcDoc={content.markup}
              referrerPolicy="no-referrer"
            />
          ) : (
            <p role="status">
              {file.blob.size > 12 * 1024 ** 2
                ? 'This page is too large to render.'
                : 'Preparing the offline viewer…'}
            </p>
          ))}
        {file && type === 'application/pdf' && (
          <PDF file={file} onPosition={onPosition} position={initial.current} />
        )}
        {file && type.startsWith('video/') && <video controls playsInline src={url} />}
        {file && type.startsWith('audio/') && <audio controls src={url} />}
        {file && type.startsWith('image/') && <img src={url} alt={file.title} />}
        {text && <pre>{text}</pre>}
        {file &&
          !type.startsWith('image/') &&
          !type.startsWith('audio/') &&
          !type.startsWith('video/') &&
          !['application/pdf', 'text/html'].includes(type) && (
            <div className="resource-download">
              <button onClick={() => download(file.blob, page.path.split('/').at(-1) || 'resource')}>
                <Download size={16} /> Save resource
              </button>
            </div>
          )}
      </div>
    </section>
  )
}
