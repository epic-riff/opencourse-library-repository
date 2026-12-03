export async function registerPWA(
  onStatus: (value: string) => void,
  onUpdate: (worker: ServiceWorker) => void,
) {
  if (!('serviceWorker' in navigator)) {
    onStatus('Offline setup requires HTTPS or localhost')
    return
  }
  try {
    const hadController = Boolean(navigator.serviceWorker.controller)
    let updating = false
    const verify = () => {
      const worker = navigator.serviceWorker.controller
      if (!worker) return
      const channel = new MessageChannel()
      channel.port1.onmessage = (event) => {
        onStatus(event.data ? 'Offline ready' : 'Offline cache incomplete')
        channel.port1.close()
      }
      worker.postMessage('verify-cache', [channel.port2])
      worker.postMessage('trim-caches')
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updating) location.reload()
      else verify()
    })
    const registration = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), {
      updateViaCache: 'none',
    })
    const check = () => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        updating = true
        onUpdate(registration.waiting)
      }
    }
    check()
    registration.addEventListener('updatefound', () =>
      registration.installing?.addEventListener('statechange', () => {
        if (registration.installing?.state === 'redundant' && !navigator.serviceWorker.controller)
          onStatus('Offline setup failed')
        check()
      }),
    )
    if (hadController) verify()
    await navigator.serviceWorker.ready
    verify()
  } catch {
    onStatus('Offline setup failed. Reload on a secure connection.')
  }
}
