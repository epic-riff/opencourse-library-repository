// Injected after the inert course markup. The application supplies the channel nonce.
const send = (kind, value) => parent.postMessage({ nonce, kind, value }, '*')
const reportScroll = () => send('scroll', scrollY)
const assetAttributes = ['href', 'src', 'poster', 'background', 'xlink:href', 'srcset', 'style']
let hydrated = false
const requestAssets = () => send('request-assets', 0)
const retryAssets = setInterval(requestAssets, 250)
setTimeout(() => clearInterval(retryAssets), 10_000)

document.addEventListener('submit', (event) => event.preventDefault())
document.addEventListener('click', (event) => {
  const link = event.target.closest('[data-course-link]')
  const toggle = event.target.closest('[data-toggle="collapse"], [data-bs-toggle="collapse"]')
  if (!link && toggle) {
    const selector = toggle.getAttribute('data-target') || toggle.getAttribute('data-bs-target')
    if (selector && /^[.#][a-zA-Z0-9_-]+$/.test(selector)) {
      const active = toggle.getAttribute('aria-expanded') !== 'true'
      document.querySelectorAll(selector).forEach((node) => node.classList.toggle('show', active))
      toggle.setAttribute('aria-expanded', String(active))
    }
  }
  if (!link) return
  event.preventDefault()
  send('link', JSON.parse(link.dataset.courseLink))
})

addEventListener('message', async (event) => {
  if (hydrated || event.source !== parent || event.data?.nonce !== nonce || event.data.kind !== 'assets')
    return
  hydrated = true
  clearInterval(retryAssets)
  const assets = event.data.value
  const generated = new Map()
  const resolveTokens = (text, stack = []) =>
    text.replace(/course-asset:(\d+)/g, (_, index) => createURL(Number(index), stack))
  const createURL = (index, stack) => {
    if (generated.has(index)) return generated.get(index)
    if (stack.includes(index) || stack.length > 40 || !assets[index]) return 'data:,'
    const value = assets[index]
    const blob =
      typeof value === 'string'
        ? new Blob([resolveTokens(value, [...stack, index])], { type: 'text/css' })
        : value
    const url = URL.createObjectURL(blob)
    generated.set(index, url)
    return url
  }
  const pending = []
  document.querySelectorAll('[data-oc-style-block]').forEach((node) => {
    node.textContent = resolveTokens(node.textContent)
    node.media = node.getAttribute('data-oc-style-block')
  })
  for (const attribute of assetAttributes) {
    const temporary = 'data-oc-' + attribute.replace(':', '-')
    document.querySelectorAll('[' + temporary + ']').forEach((node) => {
      if (node.localName === 'link') {
        pending.push(
          new Promise((resolve) => {
            node.addEventListener('load', resolve, { once: true })
            node.addEventListener('error', resolve, { once: true })
          }),
        )
      }
      const value = resolveTokens(node.getAttribute(temporary))
      if (attribute === 'xlink:href')
        node.setAttributeNS('http://www.w3.org/1999/xlink', attribute, value)
      else node.setAttribute(attribute, value)
    })
  }
  document.querySelectorAll('audio,video').forEach((node) => node.load())
  await Promise.race([Promise.allSettled(pending), new Promise((resolve) => setTimeout(resolve, 1500))])
  document
    .querySelectorAll('.hide-until-load')
    .forEach((node) => node.classList.remove('hide-until-load'))
  if (anchor) {
    try {
      const id = decodeURIComponent(anchor)
      const target = document.getElementById(id) || document.getElementsByName(id)[0]
      target?.scrollIntoView()
    } catch {
      /* Keep the page open if an anchor is malformed. */
    }
  } else {
    scrollTo(0, position)
  }
  addEventListener('scroll', reportScroll, { passive: true })
  addEventListener('pagehide', reportScroll)
})
requestAssets()
