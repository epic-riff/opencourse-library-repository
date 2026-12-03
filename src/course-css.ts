import valueParser from 'postcss-value-parser'

export function cssLinks(css: string, resolve: (address: string) => string) {
  const rewrite = (raw: string) => (/^(#|data:)/i.test(raw) ? raw : resolve(raw) || 'data:,')
  const quoted = (raw: string) => JSON.stringify(raw)
  const cssWithImports = css.replace(
    /(@import\s+)(["'])([^"']+)\2/gi,
    (_, prefix, _quote, address) => prefix + quoted(rewrite(address)),
  )
  return cssWithImports.replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]+?)\s*\)/gi, (match) => {
    const fn = valueParser(match).nodes[0]
    if (fn?.type !== 'function') return match
    const arg = fn.nodes[0]?.value
    return arg ? 'url(' + quoted(rewrite(arg)) + ')' : match
  })
}
