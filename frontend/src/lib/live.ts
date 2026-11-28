import { useEffect, useRef, useSyncExternalStore } from 'react'

/**
 * One Server-Sent Events connection (/api/live) for the whole app. The server sends "change"
 * whenever reports, potholes or their history change; subscribed pages refetch what they show.
 * No Refresh buttons needed.
 */
type Listener = () => void
const listeners = new Set<Listener>()
const statusListeners = new Set<Listener>()
let source: EventSource | null = null
let connected = false

function setConnected(v: boolean) {
  if (connected === v) return
  connected = v
  statusListeners.forEach((l) => l())
}

function notify() {
  listeners.forEach((l) => l())
}

function ensureSource() {
  if (source || typeof EventSource === 'undefined') return
  source = new EventSource('/api/live')
  source.addEventListener('open', () => setConnected(true))
  source.addEventListener('error', () => setConnected(false)) // the browser reconnects by itself
  source.addEventListener('change', (e) => {
    setConnected(true)
    try {
      if (JSON.parse((e as MessageEvent).data).first) return // the page just loaded its data
    } catch {
      /* treat as a change */
    }
    notify()
  })
  if (!visibilityHooked) {
    // Coming back to the tab: catch up at once.
    visibilityHooked = true
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') notify()
    })
  }
}
let visibilityHooked = false

function maybeClose() {
  if (listeners.size === 0 && statusListeners.size === 0 && source) {
    source.close()
    source = null
    setConnected(false)
  }
}

/** Call `onChange` (debounced) whenever the server reports a data change. */
export function useLive(onChange: () => void, delayMs = 350): void {
  const cb = useRef(onChange)
  cb.current = onChange
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const l = () => {
      clearTimeout(t)
      t = setTimeout(() => cb.current(), delayMs)
    }
    listeners.add(l)
    ensureSource()
    return () => {
      clearTimeout(t)
      listeners.delete(l)
      maybeClose()
    }
  }, [delayMs])
}

// Stable functions: a new subscribe function on every render made React resubscribe, which
// closed and reopened the EventSource in a loop.
function subscribeStatus(l: Listener) {
  statusListeners.add(l)
  ensureSource()
  return () => {
    statusListeners.delete(l)
    maybeClose()
  }
}
const getStatus = () => connected

/** Whether the live connection is up (for the "Live" chip). */
export function useLiveStatus(): boolean {
  return useSyncExternalStore(subscribeStatus, getStatus, getStatus)
}

/** After this tab changes data itself (an action, a decision), refresh every live view now. */
export function notifyLocalChange(): void {
  notify()
}
