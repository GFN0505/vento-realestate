import { notify } from '@/lib/notify'

// Registers the hand-written service worker (decision 0031) for members who add diary entries.
// A new version waits until the person taps Reload, and never takes over during a sync.

let registered = false

export function registerServiceWorker() {
  if (registered || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
  registered = true
  const container = navigator.serviceWorker
  // The first install claims this page; only a replaced worker should reload it.
  const hadController = container.controller !== null
  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((registration) => {
      const offer = (worker: ServiceWorker) => {
        if (!container.controller) return
        notify((toast) =>
          toast('A new version is ready', {
            duration: Number.POSITIVE_INFINITY,
            action: { label: 'Reload', onClick: () => void takeOver(worker) },
          }),
        )
      }
      if (registration.waiting) offer(registration.waiting)
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed') offer(worker)
        })
      })
      let reloading = false
      container.addEventListener('controllerchange', () => {
        if (!hadController || reloading) return
        reloading = true
        window.location.reload()
      })
    })
    .catch(() => {
      // No worker: the app works as before, just not offline. Try again on the next start.
      registered = false
    })
}

async function takeOver(worker: ServiceWorker) {
  const { whenSyncIdle } = await import('./runtime')
  await whenSyncIdle()
  worker.postMessage('skipWaiting')
}
