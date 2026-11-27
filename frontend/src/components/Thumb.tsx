import { useEffect, useRef, useState } from 'react'
import { staff } from '../api/client'

// Object URLs survive for the whole session so scrolling back does not refetch.
const cache = new Map<string, Promise<string>>()

export function forgetPhotos(reportId: string): void {
  for (const key of [...cache.keys()]) if (key.startsWith(`${reportId}:`)) cache.delete(key)
}

export function loadPhoto(reportId: string, index: number, original = false): Promise<string> {
  const key = `${reportId}:${index}:${original ? 'original' : 'blurred'}`
  let p = cache.get(key)
  if (!p) {
    p = staff.photo(reportId, index, original)
    p.catch(() => cache.delete(key))
    cache.set(key, p)
  }
  return p
}

/** A private report photo (staff only, faces and plates blurred), fetched when scrolled into view. */
export default function Thumb({ reportId, index = 0, size = 56, frames }: {
  reportId: string | null | undefined; index?: number; size?: number
  frames?: number // known photo count: 0 means the photos were deleted, so nothing is fetched
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || !reportId || frames === 0) return
    let alive = true
    loadPhoto(reportId, index).then((u) => alive && setUrl(u)).catch(() => alive && setUrl(null))
    return () => {
      alive = false
    }
  }, [visible, reportId, index, frames])

  return (
    <span ref={ref} className="thumb" style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" /> : <span className="thumb-ph" aria-hidden="true" />}
    </span>
  )
}
