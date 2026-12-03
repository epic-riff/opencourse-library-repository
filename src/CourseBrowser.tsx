import { useEffect, useState } from 'react'
import { ArrowLeft, BookOpen, Check, ChevronRight, FileText, Search } from 'lucide-react'
import { courseResources, groups, type CourseResource } from './course-resources'
import type { Course, Location, Progress } from './model'

type Props = {
  course: Course
  progress?: Progress
  onClose: () => void
  onOpen: (location: Location) => void
}

export function CourseBrowser({ course, progress, onClose, onOpen }: Props) {
  const [resources, setResources] = useState<CourseResource[]>()
  const [error, setError] = useState(false)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  useEffect(() => {
    let active = true
    void courseResources(course).then(
      (entries) => {
        if (active) setResources(entries)
      },
      () => {
        if (active) setError(true)
      },
    )
    return () => {
      active = false
    }
  }, [course])

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = resources?.filter(
    (item) =>
      (!group || item.group === group) &&
      terms.every((term) =>
        (item.title + ' ' + item.path + ' ' + item.group + ' ' + item.format)
          .toLowerCase()
          .includes(term),
      ),
  )
  const open = (path: string) => onOpen({ course: course.id, path, hash: '' })

  return (
    <section className="content course-browser" aria-label="Course resources">
      <button onClick={onClose}>
        <ArrowLeft size={17} /> Library
      </button>
      <div className="page-heading">
        <div>
          {course.institution && <p>{course.institution}</p>}
          <h1>{course.title}</h1>
          {course.description && <p>{course.description}</p>}
        </div>
      </div>
      <div className="course-browser-actions">
        {progress && (
          <button className="primary" onClick={() => onOpen(progress.last)}>
            <BookOpen size={17} /> Continue reading
          </button>
        )}
        <button onClick={() => open(course.entry)}>Original course site</button>
      </div>
      <div className="course-browser-filters">
        <label>
          <span className="sr-only">Search this course</span>
          <span className="course-browser-search">
            <Search size={18} />
            <input
              type="search"
              placeholder="Search this course"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </span>
        </label>
        <label>
          <span className="sr-only">Resource category</span>
          <select value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="">All categories</option>
            {groups
              .filter((name) => resources?.some((item) => item.group === name))
              .map((name) => (
                <option key={name}>{name}</option>
              ))}
          </select>
        </label>
      </div>
      {error ? (
        <p role="status">
          Could not load the resource list. You can still open the original course site.
        </p>
      ) : !resources ? (
        <p role="status">Loading resources…</p>
      ) : !matches?.length ? (
        <p role="status">
          {query || group ? 'No matching resources.' : 'No additional resources were found.'}
        </p>
      ) : (
        groups.map((name) => {
          const items = matches.filter((item) => item.group === name)
          if (!items.length) return null
          return (
            <section className="resource-group" key={name} aria-label={name}>
              <h2>
                {name} <small>{items.length}</small>
              </h2>
              <ul>
                {items.map((item) => (
                  <li key={item.path}>
                    <button onClick={() => open(item.path)}>
                      <FileText size={18} aria-hidden="true" />
                      <span>
                        {item.title}
                        <small>{item.format}</small>
                      </span>
                      {progress?.completed.includes(item.path) && (
                        <Check size={17} aria-label="Completed" />
                      )}
                      <ChevronRight size={17} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}
    </section>
  )
}
