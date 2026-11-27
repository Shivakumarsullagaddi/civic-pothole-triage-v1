import { describe, expect, it } from 'vitest'
import { KN } from '../locales/kn'

// Every source file, as text (Vite's raw import works the same in tests and needs no Node types).
const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.ts', '!../locales/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>

/** English keys used in the code: t('...') and tk('...') with a plain string literal. */
function keysInSource(): Map<string, string> {
  const found = new Map<string, string>()
  const re = /\b(?:t|tk)\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g
  for (const [file, text] of Object.entries(SOURCES)) {
    for (const m of text.matchAll(re)) found.set(m[2].replace(/\\(['"\\])/g, '$1'), file)
  }
  return found
}

const KANNADA = /[\u0C80-\u0CFF]/
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('Kannada translations', () => {
  const keys = keysInSource()

  it('finds the translated screens', () => {
    expect(keys.size).toBeGreaterThan(100)
  })

  it('has a Kannada entry for every English text in the app', () => {
    const missing = [...keys.keys()].filter((k) => !(k in KN))
    expect(missing).toEqual([])
  })

  it('writes every entry in Kannada script, with the same {placeholders}', () => {
    for (const [en, kn] of Object.entries(KN)) {
      expect(kn.trim(), en).not.toBe('')
      expect(KANNADA.test(kn), `not Kannada: ${en}`).toBe(true)
      expect(vars(kn), `placeholders differ: ${en}`).toEqual(vars(en))
    }
  })

  it('has no stale entries that the code no longer uses', () => {
    const stale = Object.keys(KN).filter((k) => !keys.has(k))
    expect(stale).toEqual([])
  })
})
