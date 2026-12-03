import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'

const sample = resolve('public/sample-course.zip')
const title = 'Introduction to Orbital Mechanics'
const ready = (page: Page) => expect(page.getByText('Offline ready', { exact: true })).toBeVisible()
const navigation = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Library navigation' }).getByRole('button', { name, exact: true })
const reader = (page: Page) => page.frameLocator('iframe[sandbox]')
const inputs = (page: Page, position = 0) => page.locator('input[type=file]').nth(position)
const openCourse = async (page: Page, name = title) => {
  await page.getByRole('button', { name: 'Open ' + name, exact: true }).click()
  await page.getByRole('button', { name: 'Original course site', exact: true }).click()
}

async function importSample(page: Page) {
  await inputs(page).setInputFiles(sample)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

test('PWA, nested, root and absolute links, assets, anchors and offline PDF', async ({
  page,
  context,
}) => {
  await page.goto('./')
  await ready(page)
  const manifest = await page.request.get('./manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  expect((await manifest.json()).scope).toBe('./')
  await importSample(page)
  await expect(page.getByText('OpenCourse Library Sample', { exact: true })).toBeVisible()
  await expect(page.getByText('Physics', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await ready(page)
  await openCourse(page)
  const frame = reader(page)
  await expect(frame.getByRole('heading', { name: title })).toBeVisible()
  await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(238, 244, 239)')
  await expect(frame.getByRole('img', { name: 'Illustration of orbit paths' })).toHaveJSProperty(
    'complete',
    true,
  )
  expect(
    await frame.locator('main img').evaluate((image: HTMLImageElement) => image.naturalWidth),
  ).toBeGreaterThan(0)
  await frame.getByRole('link', { name: 'Lesson one' }).click()
  await expect(frame.getByRole('heading', { name: 'Orbits and Gravity' })).toBeVisible()
  await expect(frame.locator('#circular')).toBeVisible()
  await frame.getByRole('link', { name: 'Jump to circular orbits' }).click()
  await expect(frame.getByRole('heading', { name: 'Circular orbits' })).toBeVisible()
  await page.getByRole('button', { name: 'Course home' }).click()
  await frame.getByRole('link', { name: 'Exercises', exact: true }).click()
  await expect(frame.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(frame.getByRole('heading', { name: title })).toBeVisible()
  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  await expect(frame.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Course home' }).click()
  await frame.getByRole('link', { name: 'Practice PDF' }).click()
  await expect(page.getByText('Page 1 of 1', { exact: true })).toBeVisible()
  await expect
    .poll(() => page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBeGreaterThan(300)
  await page.getByRole('button', { name: 'Course home' }).click()
  await frame.getByRole('link', { name: 'Online-only video' }).click()
  await expect(page.getByText('This link opens a website that requires internet access.')).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await frame.getByRole('link', { name: 'Missing worksheet' }).click()
  await expect(page.getByText('This resource is not included in the course ZIP.')).toBeVisible()
})

test('study data, offline search, categories, sorting and duplicate choices', async ({
  page,
  context,
}) => {
  await page.goto('./')
  await ready(page)
  await importSample(page)
  await inputs(page).setInputFiles(sample)
  await expect(page.getByRole('dialog', { name: 'Course already imported' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.course-card')).toHaveCount(1)
  await openCourse(page)
  await reader(page).getByRole('link', { name: 'Lesson one' }).click()
  await expect(reader(page).getByRole('heading', { name: 'Orbits and Gravity' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark complete' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await page.getByRole('button', { name: 'Mark complete' }).click()
  await expect(page.getByRole('button', { name: 'Completed', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: 'Bookmark', exact: true }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Gravity study card')
  await page.getByRole('textbox', { name: 'Notes' }).fill('quadrature revision')
  await page.getByRole('button', { name: 'Save bookmark' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await context.setOffline(true)
  await page.reload()
  await ready(page)
  await page.getByRole('button', { name: /Resume last resource/ }).click()
  await expect(reader(page).getByRole('heading', { name: 'Orbits and Gravity' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Completed', exact: true })).toBeVisible()
  await navigation(page, 'Bookmarks').click()
  await expect(page.getByText('Gravity study card')).toBeVisible()
  await navigation(page, 'Search').click()
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('quadrature')
  await expect(page.locator('.search-result')).toContainText('Gravity study card')
  await expect(page.locator('.search-result mark')).toHaveText('quadrature')
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('trajectory')
  await page.getByLabel('Filter by resource type').selectOption('Page')
  await expect(page.locator('.search-result')).toContainText('Orbits and Gravity')
  await page.getByLabel('Filter by resource type').selectOption('PDF')
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('balances')
  await expect(page.locator('.search-result')).toContainText('orbits.pdf')
  await navigation(page, 'Categories').click()
  await page.getByRole('button', { name: 'New category' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Space Science')
  await page.getByRole('button', { name: 'Create category' }).click()
  await navigation(page, 'Library').click()
  await page.getByRole('button', { name: 'Edit ' + title }).click()
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Space Science')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('button', { name: 'List view' }).click()
  await expect(page.locator('.course-grid')).toHaveClass(/list/)
  await navigation(page, 'Categories').click()
  await page.getByRole('button', { name: 'Space Science', exact: true }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await inputs(page).setInputFiles(sample)
  await page.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect(page.getByRole('progressbar', { name: 'Operation progress' })).toHaveCount(0)
  await expect(page.locator('.course-card')).toHaveCount(1)
  await expect(page.getByText('50% complete')).toBeVisible()
  await navigation(page, 'Bookmarks').click()
  await expect(page.getByText('Gravity study card')).toBeVisible()
  await navigation(page, 'Settings').click()
  await page.getByRole('combobox', { name: 'Application', exact: true }).selectOption('dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('course files, bookmarks, progress and settings restore in a fresh context', async ({
  page,
  browser,
}) => {
  await page.goto('./')
  await ready(page)
  await importSample(page)
  await openCourse(page)
  await reader(page).getByRole('link', { name: 'Exercises', exact: true }).click()
  await expect(reader(page).getByRole('heading', { name: 'Exercises' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark complete' }).click()
  await page.getByRole('button', { name: 'Bookmark', exact: true }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Exercise bookmark')
  await page.getByRole('button', { name: 'Save bookmark' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await navigation(page, 'Settings').click()
  await page.getByRole('combobox', { name: 'Application', exact: true }).selectOption('dark')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export library' }).click()
  const file = await (await download).path()
  expect(file).toBeTruthy()
  const fresh = await browser.newContext()
  try {
    const target = await fresh.newPage()
    await target.goto(new URL('./', page.url()).href)
    await ready(target)
    await navigation(target, 'Settings').click()
    await inputs(target, 1).setInputFiles(file!)
    await expect(target.getByText('Restored 1 course.')).toBeVisible()
    await expect(target.locator('html')).toHaveAttribute('data-theme', 'dark')
    await navigation(target, 'Bookmarks').click()
    await target.getByRole('button', { name: /Exercise bookmark/ }).click()
    await expect(reader(target).getByRole('heading', { name: 'Exercises' })).toBeVisible()
    await expect(target.getByRole('button', { name: 'Completed', exact: true })).toBeVisible()
  } finally {
    await fresh.close()
  }
})

async function zip(entries: Record<string, string | Blob>) {
  const writer = new ZipWriter(new BlobWriter())
  for (const [key, value] of Object.entries(entries)) {
    await writer.add(key, typeof value === 'string' ? new TextReader(value) : new BlobReader(value))
  }
  return Buffer.from(await (await writer.close()).arrayBuffer())
}

test('course sandbox, private stores, per-course routes, range requests and corrupt archives', async ({
  page,
}) => {
  await page.goto('./')
  await ready(page)
  await importSample(page)
  const existing = await page.locator('.cover img').getAttribute('src')
  const buffer = await zip({
    'index.html':
      '<title>Isolation Course</title><h1>Isolation Course</h1><script>parent.document.body.setAttribute("data-imported-script","yes");</script><img alt="Cross course" src="' +
      existing +
      '"><a href="asset.mp4">Media</a>',
    'asset.mp4': '0123456789',
  })
  await inputs(page).setInputFiles({ name: 'isolation.zip', mimeType: 'application/zip', buffer })
  await expect(page.getByRole('heading', { name: 'Isolation Course' })).toBeVisible()
  await openCourse(page, 'Isolation Course')
  await expect(reader(page).getByRole('heading', { name: 'Isolation Course' })).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-imported-script', 'yes')
  await expect(reader(page).getByRole('img', { name: /Cross course/ })).not.toHaveAttribute('src', /./)
  await reader(page).getByRole('link', { name: 'Media' }).click()
  const url = await page.locator('video').getAttribute('src')
  expect(url).toBeTruthy()
  expect(
    await page.evaluate(async (address) => {
      const response = await fetch(address!, { headers: { Range: 'bytes=2-5' } })
      return [response.status, await response.text(), response.headers.get('Content-Range')]
    }, url),
  ).toEqual([206, '2345', 'bytes 2-5/10'])
  await navigation(page, 'Library').click()
  await inputs(page).setInputFiles({
    name: 'broken.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('broken'),
  })
  await expect(page.getByText('This file is not a valid ZIP archive.', { exact: true })).toBeVisible()
  await expect(page.locator('.course-card')).toHaveCount(2)
})

test('quota failures preserve the library', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(StorageManager.prototype, 'estimate', {
      value: async () => ({ quota: 10, usage: 9 }),
    })
  })
  await page.goto('./')
  await ready(page)
  await inputs(page).setInputFiles(sample)
  await expect(
    page.getByText('Device storage is full. Free space or remove a course before retrying.'),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Build your course library' })).toBeVisible()
})

test('provided MIT OCW archive imports with nested navigation and local styling', async ({
  page,
  context,
}) => {
  const supplied = process.env.OCW_TEST_ZIP
  test.skip(!supplied, 'Set OCW_TEST_ZIP to a local copy of the MIT 8.04 archive.')
  await page.goto('./')
  await ready(page)
  await inputs(page).setInputFiles(supplied!)
  await expect(page.getByRole('heading', { name: 'Quantum Physics I', exact: true })).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByText('MIT OpenCourseWare', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await ready(page)
  await openCourse(page, 'Quantum Physics I')
  const frame = reader(page)
  await expect(
    frame.getByRole('heading', { name: 'Quantum Physics I', exact: true }).first(),
  ).toBeVisible()
  await expect(frame.locator('body')).toHaveClass(/course-home-page/)
  await expect.poll(() => frame.locator('body').evaluate(() => document.fonts.size)).toBeGreaterThan(0)
  const lectureNotes = frame.getByRole('link', { name: 'Lecture Notes', exact: true }).first()
  await lectureNotes.click()
  await expect(frame.getByRole('heading', { name: 'Lecture Notes', exact: true })).toBeVisible()
  const note = frame.locator('main a[data-course-link*="mit8_04s13_lec01"]').first()
  await note.click()
  await expect(frame.locator('a[data-course-link*=".pdf"]').first()).toBeVisible()
  await frame.locator('a[data-course-link*=".pdf"]').first().click()
  await expect(page.getByText(/Page 1 of \d+/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Resources', exact: true }).click()
  const catalog = page.getByRole('region', { name: 'Course resources' })
  const lectures = catalog.getByRole('region', { name: 'Lectures & notes' })
  await lectures.getByRole('button', { name: /Lecture 1: Introduction to Superposition.*PDF/i }).click()
  await expect(page.getByText(/Page 1 of \d+/)).toBeVisible({ timeout: 30_000 })
})

test('an application update preserves imported data and stays offline-capable', async ({
  page,
  context,
}) => {
  const { readFile, writeFile } = await import('node:fs/promises')
  const precursor = resolve('dist/precache.js')
  const original = await readFile(precursor, 'utf8')
  await page.goto('./')
  await ready(page)
  await importSample(page)
  try {
    const revised = original.replace(/(self\.BUILD_VERSION = "[a-f0-9]+)"/, '$1-test-update"')
    expect(revised).not.toBe(original)
    await writeFile(precursor, revised)
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update()
    })
    await expect(page.getByRole('button', { name: 'Apply update' })).toBeVisible()
    await page.getByRole('button', { name: 'Apply update' }).click()
    await ready(page)
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await context.setOffline(true)
    await page.reload()
    await ready(page)
    await openCourse(page)
    await expect(reader(page).getByRole('heading', { name: title })).toBeVisible()
  } finally {
    await writeFile(precursor, original)
  }
})

test('the course browser groups and filters resources and returns from the reader offline', async ({
  page,
  context,
}) => {
  await page.goto('./')
  await ready(page)
  await importSample(page)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: 'Open ' + title, exact: true }).click()
  const browser = page.getByRole('region', { name: 'Course resources' })
  await browser.getByRole('searchbox', { name: 'Search this course' }).fill('orbits.pdf')
  await browser.getByRole('button', { name: /orbits\.pdf/i }).click()
  await expect(page.getByText('Page 1 of 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Resources', exact: true }).click()
  await expect(browser.getByRole('searchbox', { name: 'Search this course' })).toHaveValue('orbits.pdf')
  await browser.getByRole('searchbox', { name: 'Search this course' }).clear()
  await browser.getByRole('combobox', { name: 'Resource category' }).selectOption('Lectures & notes')
  await expect(browser.getByRole('button', { name: /Orbits and Gravity/ })).toBeVisible()
  await expect(browser.getByRole('button', { name: /orbits\.pdf/i })).toHaveCount(0)
})
