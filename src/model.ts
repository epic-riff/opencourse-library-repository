export interface Metadata {
  title: string
  description: string
  institution: string
  subject: string
  category: string
}

export interface Course extends Metadata {
  id: string
  identity: string
  entry: string
  source: string
  thumbnail?: string
  paths: string[]
  goals: string[]
  imported: number
  bytes: number
  filename: string
}

export interface Resource {
  course: string
  path: string
  blob: Blob
  pdfIndexed?: boolean
  title: string
  text: string
}

export interface Location {
  course: string
  path: string
  hash: string
  query?: string
}

export interface Progress {
  course: string
  last: Location
  activity: number
  visited: Record<string, number>
  completed: string[]
  positions: Record<string, number>
}

export interface Bookmark extends Location {
  id: string
  title: string
  notes: string
}

export interface Preferences {
  appearance: 'auto' | 'light' | 'dark'
  layout: 'grid' | 'list'
  reading: 'original' | 'sepia'
  sort: 'title' | 'institution' | 'subject' | 'imported' | 'activity'
  categories: string[]
}
