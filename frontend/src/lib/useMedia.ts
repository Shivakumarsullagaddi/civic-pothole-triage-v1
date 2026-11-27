import { useSyncExternalStore } from 'react'

/** True while the CSS media query matches; re-renders when it changes (rotation, resize). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', onChange)
      return () => m.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** Below this width, lists render as cards instead of tables (keep in sync with staff.css). */
export const useCompact = () => useMedia('(max-width: 899px)')
