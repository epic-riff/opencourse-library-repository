import { CourseBrowser } from './CourseBrowser'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Archive,
  BookOpen,
  Bookmark as BookmarkIcon,
  Check,
  ChevronRight,
  Clock3,
  CloudOff,
  Download,
  FolderOpen,
  GraduationCap,
  Grid2X2,
  LibraryBig,
  List,
  Menu,
  Plus,
  Search as SearchIcon,
  Settings as SettingsIcon,
  Upload,
  X,
} from 'lucide-react'
import {
  db,
  defaults,
  editProgress,
  cleanImports,
  removeCourse,
  storageError,
  invalidateSearch,
} from './storage'
import { importCourse } from './importer'
import { exportBackup, exportCourse, restoreBackup } from './backup'
import { resourceURL, typeOf } from './paths'
import { registerPWA } from './pwa'
import { indexPDFs } from './pdf'
import { Reader } from './Reader'
import type { Bookmark, Course, Location, Metadata, Preferences, Progress } from './model'
import './styles.css'

const sections = [
  ['Library', LibraryBig],
  ['Continue Reading', BookOpen],
  ['Recently Opened', Clock3],
  ['Bookmarks', BookmarkIcon],
  ['Search', SearchIcon],
  ['Categories', FolderOpen],
  ['Settings', SettingsIcon],
] as const
type Section = (typeof sections)[number][0]
type Match = Location & { title: string; excerpt: string; type: string }
type Modal =
  | { kind: 'course'; course: Course }
  | { kind: 'bookmark'; bookmark: Bookmark }
  | { kind: 'duplicate'; course: Course; decide: (value: 'keep' | 'replace' | 'cancel') => void }
  | { kind: 'category' }
  | { kind: 'confirm'; title: string; message: string; action: () => Promise<void> }

const date = (time: number) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(time)
const size = (bytes: number) =>
  bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(1) + ' GB'
    : bytes >= 1024 ** 2
      ? (bytes / 1024 ** 2).toFixed(1) + ' MB'
      : Math.round(bytes / 1024) + ' KB'

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const node = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    node.current?.showModal()
  }, [])
  return (
    <dialog
      ref={node}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      aria-label={title}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

function percentage(course: Course, progress?: Progress) {
  const denominator = course.goals.length
    ? course.goals
    : course.paths.filter(
        (path) => path !== course.entry && ['text/html', 'application/pdf'].includes(typeOf(path)),
      )
  if (!denominator.length) return progress?.completed.includes(course.entry) ? 100 : 0
  const done = new Set(progress?.completed)
  return Math.round((100 * denominator.filter((path) => done.has(path)).length) / denominator.length)
}

function Cover({ course }: { course: Course }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [course.thumbnail])
  return (
    <div className="cover">
      {course.thumbnail && typeOf(course.thumbnail).startsWith('image/') && !failed ? (
        <img alt="" src={resourceURL(course.id, course.thumbnail)} onError={() => setFailed(true)} />
      ) : (
        <GraduationCap size={43} strokeWidth={1.35} />
      )}
    </div>
  )
}

function Empty({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode
  title: string
  text?: string
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {action}
    </div>
  )
}

function highlight(text: string, query: string) {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return text
  const parts = text.split(new RegExp('(' + terms.join('|') + ')', 'gi'))
  return parts.map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part))
}

function App() {
  const [courses, setCourses] = useState<Course[]>([])
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [progress, setProgress] = useState<Record<string, Progress>>({})
  const [preferences, setPreferences] = useState(defaults)
  const [section, setSection] = useState<Section>('Library')
  const [sidebar, setSidebar] = useState(() => innerWidth >= 800)
  const [offline, setOffline] = useState('Setting up offline access…')
  const [update, setUpdate] = useState<ServiceWorker>()
  const [storage, setStorage] = useState<StorageEstimate>()
  const [persistent, setPersistent] = useState<boolean>()
  const [modal, setModal] = useState<Modal>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<{ message: string; value: number }>()
  const [revision, setRevision] = useState(0)
  const [history, setHistory] = useState<{ pages: Location[]; at: number }>({ pages: [], at: -1 })
  const [category, setCategory] = useState('')
  const [bookmarkQuery, setBookmarkQuery] = useState('')
  const [query, setQuery] = useState('')
  const [courseFilter, setCourseFilter] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [matches, setMatches] = useState<Match[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const importInput = useRef<HTMLInputElement>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker | undefined>(undefined)
  const serial = useRef(0)
  const jobActive = useRef(false)
  const indexing = useRef(Promise.resolve())
  const [browsingId, setBrowsingId] = useState<string>()
  const browsing = courses.find((item) => item.id === browsingId)
  const page = history.pages[history.at]
  const course = page && courses.find((item) => item.id === page.course)

  const refresh = useCallback(async () => {
    const [catalog, saved, stats, settings] = await Promise.all([
      db.courses.toArray(),
      db.bookmarks.toArray(),
      db.progress.toArray(),
      db.settings.get('preferences'),
    ])
    setCourses(catalog)
    setBookmarks(saved)
    setProgress(Object.fromEntries(stats.map((item) => [item.course, item])))
    setPreferences({ ...defaults, ...settings?.value })
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined)
    setStorage(estimate)
  }, [])
  const report = (message: string, value: number) => setBusy({ message, value })
  const sync = useCallback(async () => {
    await invalidateSearch().catch(() => {})
    setRevision((value) => value + 1)
  }, [])
  const backgroundIndex = useCallback(
    (ids: string[]) => {
      indexing.current = indexing.current
        .then(async () => {
          let changed = false
          for (const id of ids) changed = (await indexPDFs(id)) || changed
          if (changed) await sync()
        })
        .catch(() => {})
    },
    [sync],
  )
  useEffect(() => {
    void refresh()
      .then(cleanImports)
      .then(async () => backgroundIndex((await db.courses.toArray()).map((item) => item.id)))
      .catch((error) => setNotice(storageError(error)))
    void navigator.storage
      ?.persisted?.()
      .then(setPersistent)
      .catch(() => {})
    void registerPWA(setOffline, setUpdate)
    worker.current = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' })
    worker.current.onmessage = (event) => {
      if (event.data.serial !== serial.current) return
      setMatches(event.data.matches || [])
      setSearchError(event.data.error || '')
      setSearching(false)
    }
    worker.current.onerror = () => {
      setSearchError('Search is temporarily unavailable.')
      setSearching(false)
    }
    return () => worker.current?.terminate()
  }, [refresh, backgroundIndex])
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.appearance
  }, [preferences.appearance])
  useEffect(() => {
    const request = ++serial.current
    if (section !== 'Search' || !query.trim()) {
      setMatches([])
      setSearching(false)
      setSearchError('')
      return
    }
    setSearching(true)
    setSearchError('')
    const delay = setTimeout(
      () =>
        worker.current?.postMessage({
          revision,
          serial: request,
          query: query.trim(),
          course: courseFilter,
          subject: subjectFilter,
          type: typeFilter,
        }),
      180,
    )
    return () => clearTimeout(delay)
  }, [query, section, courseFilter, subjectFilter, typeFilter, revision])

  const clearReader = () => setHistory({ pages: [], at: -1 })
  const closeReader = () => {
    clearReader()
    setBrowsingId(undefined)
  }
  const browseCourse = (id: string) => {
    clearReader()
    setBrowsingId(id)
  }
  const navigate = useCallback((next: Location) => {
    setHistory((current) => {
      const active = current.pages[current.at]
      if (
        active &&
        active.course === next.course &&
        active.path === next.path &&
        active.hash === next.hash &&
        active.query === next.query
      )
        return current
      const pages = [...current.pages.slice(0, current.at + 1), next]
      return { pages, at: pages.length - 1 }
    })
  }, [])
  const selectSection = (next: Section) => {
    closeReader()
    setSection(next)
    if (next === 'Categories') setCategory('')
    if (innerWidth < 800) setSidebar(false)
    if (next === 'Search') setTimeout(() => searchInput.current?.focus(), 0)
  }
  const changePreferences = async (change: Partial<Preferences>) => {
    const value = { ...preferences, ...change }
    setPreferences(value)
    try {
      await db.settings.put({ key: 'preferences', value })
    } catch (error) {
      setNotice(storageError(error))
      await refresh()
    }
  }
  useEffect(() => {
    if (!page) return
    // Depends on navigation, not live progress, so bookmarking or scrolling cannot create a visit.
    const now = Date.now()
    void editProgress(page.course, (current) => ({
      course: page.course,
      last: page,
      activity: now,
      visited: { ...current?.visited, [page.path]: now },
      completed: current?.completed || [],
      positions: current?.positions || {},
    }))
      .then(async () => {
        const item = await db.progress.get(page.course)
        if (item) setProgress((items) => ({ ...items, [page.course]: item }))
      })
      .catch((error) => setNotice(storageError(error)))
  }, [page])
  const positionWrite = useRef({
    at: 0,
    pending: undefined as ReturnType<typeof setTimeout> | undefined,
  })
  const position = useCallback(
    (value: number) => {
      if (!page) return
      const write = () => {
        positionWrite.current.at = Date.now()
        void editProgress(
          page.course,
          (current) =>
            current && {
              ...current,
              positions: { ...current.positions, [page.path]: value },
            },
        )
          .then(async () => {
            const next = await db.progress.get(page.course)
            if (next) setProgress((items) => ({ ...items, [page.course]: next }))
          })
          .catch((error) => setNotice(storageError(error)))
      }
      clearTimeout(positionWrite.current.pending)
      if (Date.now() - positionWrite.current.at >= 180) write()
      else positionWrite.current.pending = setTimeout(write, 180)
    },
    [page],
  )
  const toggleComplete = async () => {
    if (!page) return
    try {
      await editProgress(
        page.course,
        (current) =>
          current && {
            ...current,
            completed: current.completed.includes(page.path)
              ? current.completed.filter((path) => path !== page.path)
              : [...current.completed, page.path],
          },
      )
      await refresh()
    } catch (error) {
      setNotice(storageError(error))
    }
  }

  async function doJob(message: string, work: () => Promise<void>) {
    if (jobActive.current) return
    jobActive.current = true
    setNotice('')
    report(message, 0)
    try {
      if (navigator.locks) await navigator.locks.request('opencourse-library-operation', work)
      else await work()
      await refresh()
    } catch (error) {
      setNotice(storageError(error))
      await refresh().catch(() => {})
    } finally {
      jobActive.current = false
      setBusy(undefined)
    }
  }
  function requestStorage() {
    if (navigator.storage?.persist) {
      void navigator.storage
        .persist()
        .then(setPersistent)
        .catch(() => {})
    }
  }
  function receiveImport(file?: File) {
    if (!file) return
    requestStorage()
    void doJob('Reading ZIP…', async () => {
      const imported = await importCourse(
        file,
        report,
        (duplicate) =>
          new Promise((resolve) => setModal({ kind: 'duplicate', course: duplicate, decide: resolve })),
      )
      if (imported) {
        setSection('Library')
        setNotice('Imported ' + imported.title + '.')
        await sync()
        backgroundIndex([imported.id])
      }
    })
  }
  function receiveRestore(file?: File) {
    if (!file) return
    requestStorage()
    void doJob('Opening backup…', async () => {
      const result = await restoreBackup(file, report)
      setNotice(
        'Restored ' +
          result.restored +
          (result.restored === 1 ? ' course.' : ' courses.') +
          (result.skipped
            ? ' Import the matching course ZIPs to restore ' + result.skipped + ' remaining records.'
            : ''),
      )
      await sync()
      backgroundIndex((await db.courses.toArray()).map((item) => item.id))
    })
  }

  const closeModal = () => {
    if (modal?.kind === 'duplicate') modal.decide('cancel')
    setModal(undefined)
  }
  const decide = (value: 'keep' | 'replace' | 'cancel') => {
    if (modal?.kind !== 'duplicate') return
    modal.decide(value)
    setModal(undefined)
  }
  const alertConfirm = (title: string, message: string, action: () => Promise<void>) =>
    setModal({ kind: 'confirm', title, message, action })
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (!modal) return
    const field = (key: string) => String(data.get(key) || '').trim()
    try {
      if (modal.kind === 'course') {
        const metadata: Metadata = {
          title: field('title'),
          description: field('description'),
          institution: field('institution'),
          subject: field('subject'),
          category: field('category'),
        }
        if (!metadata.title) return
        await db.courses.update(modal.course.id, { ...metadata })
      }
      if (modal.kind === 'bookmark') {
        if (!field('title')) return
        await db.bookmarks.put({ ...modal.bookmark, title: field('title'), notes: field('notes') })
      }
      if (modal.kind === 'category') {
        const name = field('category')
        if (!name || preferences.categories.some((item) => item.toLowerCase() === name.toLowerCase())) {
          setNotice('Enter a new category name.')
          return
        }
        await changePreferences({ categories: [...preferences.categories, name] })
        setCategory(name)
      }
      setModal(undefined)
      await refresh()
      await sync()
    } catch (error) {
      setNotice(storageError(error))
    }
  }

  const openCourse = (item: Course, resume = false) => {
    if (resume && progress[item.id]) navigate(progress[item.id].last)
    else browseCourse(item.id)
  }
  const lastOpened = (item: Course) => progress[item.id]?.activity || 0
  const recent = [...courses].filter(lastOpened).sort((a, b) => lastOpened(b) - lastOpened(a))
  const categories = [
    ...new Set([...preferences.categories, ...courses.map((item) => item.category).filter(Boolean)]),
  ].sort()
  const subjects = [...new Set(courses.map((item) => item.subject).filter(Boolean))].sort()
  const sorted = [...courses].sort((a, b) => {
    const sort = preferences.sort
    if (sort === 'activity') return lastOpened(b) - lastOpened(a) || a.title.localeCompare(b.title)
    if (sort === 'imported') return b.imported - a.imported
    return a[sort].localeCompare(b[sort]) || a.title.localeCompare(b.title)
  })
  const visible =
    section === 'Library'
      ? sorted
      : section === 'Categories'
        ? sorted.filter((item) => item.category === category)
        : recent
  const importButton = (
    <button className="primary" onClick={() => importInput.current?.click()} disabled={Boolean(busy)}>
      <Plus size={18} /> Import course
    </button>
  )

  function card(item: Course, resume = false) {
    const stats = progress[item.id]
    const percent = percentage(item, stats)
    return (
      <article className="course-card" key={item.id}>
        <button
          className="cover-button"
          onClick={() => openCourse(item, resume)}
          aria-label={(resume ? 'Continue reading ' : 'Open ') + item.title}
        >
          <Cover course={item} />
        </button>
        <div className="course-info">
          {item.institution && <div className="institution">{item.institution}</div>}
          <h2>
            <button className="title-button" onClick={() => openCourse(item, resume)}>
              {item.title}
            </button>
          </h2>
          {item.subject && <p className="subject">{item.subject}</p>}
          {item.description && <p className="description">{item.description}</p>}
          <div className="completion">
            <progress value={percent} max={100} aria-label={item.title + ' completion'} />
            <span>{percent}% complete</span>
          </div>
          <div className="card-footer">
            <span>{stats ? 'Opened ' + date(stats.activity) : 'Imported ' + date(item.imported)}</span>
            <button
              aria-label={'Edit ' + item.title}
              onClick={() => setModal({ kind: 'course', course: item })}
            >
              Details
            </button>
          </div>
        </div>
      </article>
    )
  }

  return (
    <div className="shell">
      <input
        ref={importInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(event) => {
          receiveImport(event.target.files?.[0])
          event.currentTarget.value = ''
        }}
      />
      <input
        ref={restoreInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(event) => {
          receiveRestore(event.target.files?.[0])
          event.currentTarget.value = ''
        }}
      />
      {sidebar && (
        <aside className="sidebar">
          <div className="brand">
            <img src="icon-192.png" alt="" />
            <span>
              OpenCourse<small>Library</small>
            </span>
            <button
              className="sidebar-close icon-button"
              aria-label="Close sidebar"
              onClick={() => setSidebar(false)}
            >
              <X />
            </button>
          </div>
          <nav aria-label="Library navigation">
            {sections.map(([name, Icon]) => (
              <button
                key={name}
                aria-current={section === name && !page && !browsing ? 'page' : undefined}
                onClick={() => selectSection(name)}
              >
                <Icon size={19} />
                <span>{name}</span>
              </button>
            ))}
          </nav>
          <div className="offline-status" title={offline}>
            <CloudOff size={17} />
            <span>{offline}</span>
          </div>
        </aside>
      )}
      <main>
        {!course && !browsing && (
          <header className="topbar">
            <button
              className="icon-button"
              aria-label={sidebar ? 'Hide sidebar' : 'Show sidebar'}
              onClick={() => setSidebar(!sidebar)}
            >
              <Menu />
            </button>
            <span className="compact-brand">OpenCourse Library</span>
            {importButton}
          </header>
        )}
        {update && (
          <div className="banner">
            <span>An application update is ready.</span>
            <button disabled={Boolean(busy)} onClick={() => update.postMessage('activate-update')}>
              Apply update
            </button>
          </div>
        )}
        {busy && (
          <div className="banner" role="status">
            <span>{busy.message}</span>
            <progress value={busy.value} max={1} aria-label="Operation progress" />
          </div>
        )}
        {notice && (
          <div className="banner" role="status">
            <span>{notice}</span>
            <button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice('')}>
              <X size={17} />
            </button>
          </div>
        )}
        {browsing && (
          <div hidden={Boolean(page)}>
            <CourseBrowser
              key={browsing.id}
              course={browsing}
              progress={progress[browsing.id]}
              onClose={closeReader}
              onOpen={navigate}
            />
          </div>
        )}
        {course && page && (
          <Reader
            key={page.course + ':' + page.path + ':' + page.hash + ':' + (page.query || '')}
            course={course}
            page={page}
            reading={preferences.reading}
            position={progress[course.id]?.positions[page.path] || 0}
            completed={Boolean(progress[course.id]?.completed.includes(page.path))}
            canBack={history.at > 0}
            canForward={history.at < history.pages.length - 1}
            onClose={closeReader}
            onBrowse={() => browseCourse(course.id)}
            onGo={navigate}
            onHistory={(offset) => setHistory((current) => ({ ...current, at: current.at + offset }))}
            onComplete={() => void toggleComplete()}
            onPosition={position}
            onBookmark={(title) =>
              setModal({
                kind: 'bookmark',
                bookmark: { ...page, id: crypto.randomUUID(), title, notes: '' },
              })
            }
          />
        )}
        {!course && !browsing && (
          <div className="content">
            <div className="page-heading">
              <div>
                <h1>{section}</h1>
                {section === 'Library' && (
                  <p>
                    {courses.length} {courses.length === 1 ? 'course' : 'courses'} ·{' '}
                    {size(courses.reduce((sum, item) => sum + item.bytes, 0))} stored on this device
                  </p>
                )}
              </div>
              {section === 'Library' && courses.length > 0 && (
                <div className="view-controls">
                  <label className="sr-only" htmlFor="sorting">
                    Sort courses
                  </label>
                  <select
                    id="sorting"
                    value={preferences.sort}
                    onChange={(event) =>
                      void changePreferences({ sort: event.target.value as Preferences['sort'] })
                    }
                  >
                    <option value="title">Title</option>
                    <option value="institution">Institution</option>
                    <option value="subject">Subject</option>
                    <option value="imported">Import date</option>
                    <option value="activity">Recent activity</option>
                  </select>
                  <div className="segments">
                    <button
                      className="icon-button"
                      aria-label="Grid view"
                      aria-pressed={preferences.layout === 'grid'}
                      onClick={() => void changePreferences({ layout: 'grid' })}
                    >
                      <Grid2X2 size={17} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="List view"
                      aria-pressed={preferences.layout === 'list'}
                      onClick={() => void changePreferences({ layout: 'list' })}
                    >
                      <List size={18} />
                    </button>
                  </div>
                </div>
              )}
              {section === 'Categories' && (
                <button onClick={() => setModal({ kind: 'category' })}>
                  <Plus size={17} /> New category
                </button>
              )}
            </div>
            {section === 'Library' && recent.length > 0 && (
              <section className="resume-section">
                <h2>Continue reading</h2>
                <button className="resume" onClick={() => openCourse(recent[0], true)}>
                  <BookOpen size={24} />
                  <span>
                    <strong>{recent[0].title}</strong>
                    <small>Resume last resource</small>
                  </span>
                  <ChevronRight size={19} />
                </button>
              </section>
            )}
            {section === 'Categories' && categories.length > 0 && (
              <div className="category-tabs" aria-label="Categories">
                {categories.map((item) => (
                  <button key={item} aria-pressed={item === category} onClick={() => setCategory(item)}>
                    <FolderOpen size={17} /> {item}
                  </button>
                ))}
                {category && (
                  <button
                    onClick={() =>
                      alertConfirm(
                        'Delete category?',
                        'Courses in this category will stay in your library.',
                        async () => {
                          await db.courses.bulkPut(
                            courses
                              .filter((item) => item.category === category)
                              .map((item) => ({ ...item, category: '' })),
                          )
                          await changePreferences({
                            categories: preferences.categories.filter((item) => item !== category),
                          })
                          setCategory('')
                        },
                      )
                    }
                  >
                    Delete category
                  </button>
                )}
              </div>
            )}
            {['Library', 'Continue Reading', 'Recently Opened', 'Categories'].includes(section) &&
              (visible.length && (section !== 'Categories' || category) ? (
                <div className={'course-grid ' + preferences.layout}>
                  {visible.map((item) =>
                    card(item, section === 'Continue Reading' || section === 'Recently Opened'),
                  )}
                </div>
              ) : section === 'Library' ? (
                <Empty
                  icon={<LibraryBig />}
                  title="Build your course library"
                  text="Import a static course ZIP from Files to read lectures, notes, and PDFs offline."
                  action={importButton}
                />
              ) : section === 'Categories' ? (
                <Empty
                  icon={<FolderOpen />}
                  title={category ? 'No courses in this category' : 'Organize your courses'}
                  text={
                    category
                      ? 'Assign a category from a course’s Details panel.'
                      : 'Create a category to collect related courses.'
                  }
                />
              ) : (
                <Empty icon={<BookOpen />} title="No courses opened yet" />
              ))}
            {section === 'Bookmarks' && (
              <section>
                <div className="input-wrap">
                  <SearchIcon size={18} />
                  <input
                    aria-label="Search bookmarks"
                    type="search"
                    placeholder="Search bookmarks"
                    value={bookmarkQuery}
                    onChange={(event) => setBookmarkQuery(event.target.value)}
                  />
                </div>
                {courses.map((item) => {
                  const saved = bookmarks.filter(
                    (bookmark) =>
                      bookmark.course === item.id &&
                      (bookmark.title + ' ' + bookmark.notes)
                        .toLowerCase()
                        .includes(bookmarkQuery.toLowerCase()),
                  )
                  return (
                    saved.length > 0 && (
                      <div className="bookmark-group" key={item.id}>
                        <h2>{item.title}</h2>
                        {saved.map((bookmark) => (
                          <article className="result" key={bookmark.id}>
                            <button className="result-link" onClick={() => navigate(bookmark)}>
                              <BookmarkIcon size={18} />
                              <span>
                                <strong>{bookmark.title}</strong>
                                <small>{bookmark.notes || bookmark.path}</small>
                              </span>
                            </button>
                            <button onClick={() => setModal({ kind: 'bookmark', bookmark })}>
                              Edit
                            </button>
                            <button
                              onClick={() =>
                                alertConfirm('Delete bookmark?', bookmark.title, () =>
                                  db.bookmarks.delete(bookmark.id),
                                )
                              }
                            >
                              Delete
                            </button>
                          </article>
                        ))}
                      </div>
                    )
                  )
                })}
                {!bookmarks.some((bookmark) =>
                  (bookmark.title + ' ' + bookmark.notes)
                    .toLowerCase()
                    .includes(bookmarkQuery.toLowerCase()),
                ) && (
                  <Empty
                    icon={<BookmarkIcon />}
                    title={bookmarkQuery ? 'No matching bookmarks' : 'No bookmarks yet'}
                    text={
                      bookmarkQuery ? undefined : 'Bookmark a course page or resource from the reader.'
                    }
                  />
                )}
                {bookmarks.length > 0 && (
                  <button
                    className="utility"
                    onClick={() => void doJob('Exporting bookmarks…', () => exportBackup('bookmarks'))}
                  >
                    <Download size={17} /> Export bookmarks
                  </button>
                )}
              </section>
            )}
            {section === 'Search' && (
              <section>
                <div className="input-wrap">
                  <SearchIcon size={18} />
                  <input
                    ref={searchInput}
                    aria-label="Search courses"
                    type="search"
                    placeholder="Search courses, resources, and bookmarks"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <div className="filters">
                  <select
                    aria-label="Filter by course"
                    value={courseFilter}
                    onChange={(event) => setCourseFilter(event.target.value)}
                  >
                    <option value="">All courses</option>
                    {courses.map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by subject"
                    value={subjectFilter}
                    onChange={(event) => setSubjectFilter(event.target.value)}
                  >
                    <option value="">All subjects</option>
                    {subjects.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by resource type"
                    value={typeFilter}
                    onChange={(event) => setTypeFilter(event.target.value)}
                  >
                    <option value="">All resource types</option>
                    {['Course', 'Page', 'PDF', 'Resource', 'Bookmark'].map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                </div>
                {searchError ? (
                  <p role="status">{searchError}</p>
                ) : searching ? (
                  <p role="status">Searching library…</p>
                ) : query.trim() && !matches.length ? (
                  <Empty icon={<SearchIcon />} title="No matching resources" />
                ) : (
                  <div>
                    {matches.map((match, index) => (
                      <button
                        className="search-result"
                        key={match.course + match.path + index}
                        onClick={() => navigate(match)}
                      >
                        <small>
                          {courses.find((item) => item.id === match.course)?.title} · {match.type}
                        </small>
                        <strong>{highlight(match.title, query)}</strong>
                        {match.excerpt && <p>{highlight(match.excerpt, query)}</p>}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
            {section === 'Settings' && (
              <div className="setting-panels">
                <section>
                  <h2>Appearance</h2>
                  <label>
                    Application{' '}
                    <select
                      value={preferences.appearance}
                      onChange={(event) =>
                        void changePreferences({
                          appearance: event.target.value as Preferences['appearance'],
                        })
                      }
                    >
                      <option value="auto">System</option>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                    </select>
                  </label>
                  <label>
                    Course pages{' '}
                    <select
                      value={preferences.reading}
                      onChange={(event) =>
                        void changePreferences({
                          reading: event.target.value as Preferences['reading'],
                        })
                      }
                    >
                      <option value="original">Original</option>
                      <option value="sepia">Sepia</option>
                    </select>
                  </label>
                </section>
                <section>
                  <h2>Local storage</h2>
                  <p>
                    {storage?.quota
                      ? size(storage.usage || 0) +
                        ' used · ' +
                        size(Math.max(0, storage.quota - (storage.usage || 0))) +
                        ' estimated available'
                      : 'Storage estimate unavailable.'}
                  </p>
                  <p>
                    {persistent
                      ? 'Persistent storage granted.'
                      : 'Your browser may remove local data when space is low. Keep a backup in Files.'}
                  </p>
                  {!persistent && <button onClick={requestStorage}>Request persistent storage</button>}
                </section>
                <section>
                  <h2>Backup and restore</h2>
                  <p>
                    Library backups include course files and study data. Metadata backups can be restored
                    after importing the original course ZIPs.
                  </p>
                  <div className="filters">
                    <button
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void doJob('Preparing library backup…', () =>
                          exportBackup('full', undefined, report),
                        )
                      }
                    >
                      <Archive size={17} /> Export library
                    </button>
                    <button
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void doJob('Preparing metadata backup…', () => exportBackup('metadata'))
                      }
                    >
                      <Download size={17} /> Export metadata
                    </button>
                    <button disabled={Boolean(busy)} onClick={() => restoreInput.current?.click()}>
                      <Upload size={17} /> Restore backup
                    </button>
                  </div>
                </section>
                <section>
                  <h2>Install on iPad</h2>
                  <p>
                    Open this app in Safari. Choose <strong>Share</strong>, then{' '}
                    <strong>Add to Home Screen</strong>. Open the Home Screen app and wait for{' '}
                    <strong>Offline ready</strong> before disconnecting.
                  </p>
                  <p role="status">{offline}</p>
                  <a className="button" href="sample-course.zip" download>
                    <Download size={17} /> Download sample course
                  </a>
                </section>
              </div>
            )}
          </div>
        )}
      </main>
      {modal?.kind === 'duplicate' && (
        <Dialog title="Course already imported" onClose={closeModal}>
          <p>
            {modal.course.title} is already in your library. Replace keeps study data for resources that
            still exist.
          </p>
          <div className="dialog-actions">
            <button onClick={() => decide('cancel')}>Cancel</button>
            <button onClick={() => decide('keep')}>Keep both</button>
            <button className="primary" onClick={() => decide('replace')}>
              Replace
            </button>
          </div>
        </Dialog>
      )}
      {modal?.kind === 'confirm' && (
        <Dialog title={modal.title} onClose={closeModal}>
          <p>{modal.message}</p>
          <div className="dialog-actions">
            <button onClick={closeModal}>Cancel</button>
            <button
              className="danger"
              onClick={() => {
                const action = modal.action
                setModal(undefined)
                void doJob('Updating library…', async () => {
                  await action()
                  await sync()
                })
              }}
            >
              Confirm
            </button>
          </div>
        </Dialog>
      )}
      {modal?.kind === 'course' && (
        <Dialog title="Course details" onClose={closeModal}>
          <form onSubmit={submit}>
            <label>
              Title
              <input name="title" defaultValue={modal.course.title} required />
            </label>
            <label>
              Description
              <textarea name="description" defaultValue={modal.course.description} rows={3} />
            </label>
            <label>
              Institution
              <input name="institution" defaultValue={modal.course.institution} />
            </label>
            <label>
              Subject
              <input name="subject" defaultValue={modal.course.subject} />
            </label>
            <label>
              Category
              <select name="category" defaultValue={modal.course.category}>
                <option value="">Uncategorized</option>
                {categories.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <div className="dialog-actions">
              <button type="button" onClick={closeModal}>
                Cancel
              </button>
              <button className="primary">Save changes</button>
            </div>
          </form>
          <div className="detail-tools">
            <p>
              {modal.course.paths.length} files · {size(modal.course.bytes)}
              {progress[modal.course.id]
                ? ' · ' + Object.keys(progress[modal.course.id].visited).length + ' visited'
                : ''}
            </p>
            <button
              onClick={() => {
                const item = modal.course
                closeModal()
                void doJob('Preparing course backup…', () => exportCourse(item, report))
              }}
            >
              <Download size={16} /> Export course
            </button>
            <button
              onClick={() =>
                alertConfirm(
                  'Reset reading progress?',
                  'This clears visited pages, completion, and reading positions.',
                  () => db.progress.delete(modal.course.id),
                )
              }
            >
              Reset progress
            </button>
            <button
              className="danger"
              onClick={() =>
                alertConfirm(
                  'Delete course?',
                  'This removes the course, its bookmarks, and its progress from this device.',
                  () => removeCourse(modal.course.id),
                )
              }
            >
              Delete course
            </button>
          </div>
        </Dialog>
      )}
      {modal?.kind === 'bookmark' && (
        <Dialog
          title={
            bookmarks.some((item) => item.id === modal.bookmark.id) ? 'Edit bookmark' : 'New bookmark'
          }
          onClose={closeModal}
        >
          <form onSubmit={submit}>
            <label>
              Name
              <input name="title" required defaultValue={modal.bookmark.title} />
            </label>
            <label>
              Notes
              <textarea name="notes" rows={4} defaultValue={modal.bookmark.notes} />
            </label>
            <div className="dialog-actions">
              <button type="button" onClick={closeModal}>
                Cancel
              </button>
              <button className="primary">
                <Check size={17} /> Save bookmark
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {modal?.kind === 'category' && (
        <Dialog title="New category" onClose={closeModal}>
          <form onSubmit={submit}>
            <label>
              Name
              <input name="category" required maxLength={80} />
            </label>
            <div className="dialog-actions">
              <button type="button" onClick={closeModal}>
                Cancel
              </button>
              <button className="primary">Create category</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
