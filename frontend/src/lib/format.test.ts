import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ago, deadlineUsed, dueText, pct, STATUS_COLORS, STATUS_ICON, STATUS_LABEL, wardLabel } from './format'

describe('deadline text', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('says how long is left, or how late it is', () => {
    expect(dueText('2026-11-30T12:00:00Z')).toBe('Due in 3 days')
    expect(dueText('2026-11-27T17:00:00Z')).toBe('Due in 5 h')
    expect(dueText('2026-11-25T12:00:00Z')).toBe('Overdue by 2 days')
    expect(dueText(null)).toBe('No deadline')
  })

  it('measures how much of the deadline window is used', () => {
    expect(deadlineUsed('2026-11-26T12:00:00Z', '2026-11-28T12:00:00Z')).toBeCloseTo(0.5)
    expect(deadlineUsed('2026-11-20T12:00:00Z', '2026-11-25T12:00:00Z')).toBe(1) // overdue caps at 1
    expect(deadlineUsed('2026-11-27T12:00:00Z', null)).toBeNull()
  })

  it('writes relative times in plain words', () => {
    expect(ago('2026-11-27T11:59:30Z')).toBe('just now')
    expect(ago('2026-11-27T11:30:00Z')).toBe('30 min ago')
    expect(ago('2026-11-24T12:00:00Z')).toBe('3 days ago')
  })
})

describe('labels', () => {
  it('gives every status a label, an icon and a colour (never colour alone)', () => {
    for (const status of Object.keys(STATUS_LABEL)) {
      expect(STATUS_ICON[status], status).toBeTruthy()
      expect(STATUS_COLORS[status], status).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('formats percentages and ward names', () => {
    expect(pct(0.707)).toBe('71%')
    expect(pct(null)).toBe('—')
    expect(wardLabel({ ward_no: 15, ward_name: 'Indiranagar' })).toBe('Ward 15 · Indiranagar')
    expect(wardLabel({ ward_no: null, ward_name: null })).toBe('Outside GBA wards')
  })
})
