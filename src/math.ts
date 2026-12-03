import { renderToString } from 'katex'

const expressions = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g

export function renderMath(doc: DocumentFragment) {
  function replace(text: string, displayMode: boolean) {
    const template = document.createElement('template')
    try {
      template.innerHTML = renderToString(text, {
        displayMode,
        output: 'mathml',
        trust: false,
        throwOnError: true,
        maxExpand: 1000,
        maxSize: 40,
      })
    } catch {
      return
    }
    return template.content
  }
  doc.querySelectorAll('script[type^="math/tex"]').forEach((node) => {
    const math = replace(node.textContent || '', !!node.getAttribute('type')?.includes('display'))
    if (math) node.replaceWith(math)
  })
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT)
  const candidates: Text[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (
      !text.parentElement?.closest('script,style,pre,code,math,textarea,svg') &&
      /\\[(\[]|\$\$/.test(text.data)
    )
      candidates.push(text)
  }
  for (const node of candidates) {
    let end = 0
    const fragment = document.createDocumentFragment()
    for (const match of node.data.matchAll(expressions)) {
      const math = replace(match[1] || match[2] || match[3], !match[1])
      if (!math) continue
      fragment.append(node.data.slice(end, match.index), math)
      end = match.index + match[0].length
    }
    if (end) {
      fragment.append(node.data.slice(end))
      node.replaceWith(fragment)
    }
  }
}
