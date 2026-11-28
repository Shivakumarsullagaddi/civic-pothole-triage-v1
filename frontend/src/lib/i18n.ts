/*
 * English / Kannada switch.
 *
 * The English text is the key: t(englishText) returns the Kannada entry from locales/kn.ts when
 * Kannada is on, and the English text otherwise. Variables use {name} placeholders, filled from the
 * second argument. A test (i18n.test.ts) fails when any English text in the source has no entry.
 *
 * The choice is remembered on this device. Official names (wards, offices) are never translated by
 * us: when the data has an official Kannada name (name_kn) the UI shows that instead.
 */
import { useSyncExternalStore } from 'react'
import { KN } from '../locales/kn'

export type Lang = 'en' | 'kn'
const KEY = 'mrv-lang'

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'kn') return saved
  } catch { /* private mode: fall through */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('kn') ? 'kn' : 'en'
}

let current: Lang = typeof window === 'undefined' ? 'en' : initial()
const listeners = new Set<() => void>()
if (typeof document !== 'undefined') document.documentElement.lang = current

export const getLang = (): Lang => current

export function setLang(next: Lang): void {
  if (next === current) return
  current = next
  try { localStorage.setItem(KEY, next) } catch { /* not remembered, still switches */ }
  document.documentElement.lang = next
  listeners.forEach((f) => f())
}

/** Re-renders the caller when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => { listeners.add(f); return () => { listeners.delete(f) } },
    getLang,
    () => 'en' as Lang,
  )
}

/** Marks English text that is translated later with t(value), so the translation test finds it. */
export const tk = (text: string): string => text

/** The staff portal is English for now: no half-translated screens for officers. */
const staffPage = (): boolean => typeof window !== 'undefined' && window.location.pathname.startsWith('/staff')

export function t(text: string, vars?: Record<string, string | number>): string {
  let s = current === 'kn' && !staffPage() ? (KN[text] ?? text) : text
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
  return s
}

/** Locale for dates and numbers (Western digits in both, as on Karnataka government sites). */
export const locale = (): string => (current === 'kn' && !staffPage() ? 'kn-IN' : 'en-IN')

/** Official name in the current language when the data has one. */
export const official = (en: string, kn?: string | null): string => (current === 'kn' && !staffPage() && kn ? kn : en)
