import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, join } from 'node:path'

const dir = 'dist'
const dependencies = [
  '@zip.js/zip.js',
  'dexie',
  'entities',
  'katex',
  'lucide-react',
  'minisearch',
  'parse5',
  'pdfjs-dist',
  'postcss-value-parser',
  'react',
  'react-dom',
  'scheduler',
]
const notices = []
for (const name of dependencies) {
  const folder = join('node_modules', name)
  const licenses = (await readdir(folder)).filter((file) => /^(license|notice)(\.[a-z]+)?$/i.test(file))
  for (const file of licenses)
    notices.push(name + ' — ' + file + '\n\n' + (await readFile(join(folder, file), 'utf8')))
}
await copyFile('LICENSE', join(dir, 'LICENSE.txt'))
await writeFile(join(dir, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n' + '—'.repeat(40) + '\n\n'))

const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && !['precache.js', '.nojekyll'].includes(basename(entry.name)))
  .map((entry) =>
    join(entry.parentPath, entry.name)
      .slice(dir.length + 1)
      .replaceAll('\\', '/'),
  )
  .sort()
const hash = createHash('sha256')
for (const path of files) hash.update(await readFile(join(dir, path)))
const version = hash.digest('hex').slice(0, 16)
// The imported script must visibly change whenever a precached build changes.
await writeFile(
  join(dir, 'precache.js'),
  'self.BUILD_VERSION = ' +
    JSON.stringify(version) +
    '\nself.APP_FILES = ' +
    JSON.stringify(files.filter((path) => path !== 'sw.js')) +
    '\n',
)
await writeFile(join(dir, '.nojekyll'), '')
