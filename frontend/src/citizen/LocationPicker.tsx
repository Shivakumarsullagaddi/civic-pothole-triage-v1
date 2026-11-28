import { useEffect, useRef, useState } from 'react'
import Map, { type MapRef } from 'react-map-gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'
import { api, type WardHit, type WardOut } from '../api/client'
import { Icon } from '../components/ui'
import { official, t } from '../lib/i18n'
import { BENGALURU, OSM_STYLE } from '../lib/mapStyle'

// Stable objects: a new object on every render makes the map re-apply its controls.
const ATTRIBUTION = { compact: true }
const MOVE_EPS = 1e-6 // ~10 cm: smaller "moves" are layout jitter, not the person panning

/**
 * No GPS? Move the map so the pin sits on the pothole, or search a ward by name or number
 * (our own 369 GBA wards, no geocoding service). A hand-placed pin is honest about itself:
 * the report is held until a second report or a person confirms it.
 */
export default function LocationPicker({ start, onPick, onClose }: {
  start: { lat: number; lng: number } | null
  onPick: (p: { lat: number; lng: number }) => void
  onClose: () => void
}) {
  const mapRef = useRef<MapRef>(null)
  const [center, setCenter] = useState(start ?? { lat: BENGALURU.latitude, lng: BENGALURU.longitude })
  // The last ward found stays on screen while the next lookup runs, so the button never flickers.
  const [ward, setWard] = useState<WardOut | null | undefined>(undefined)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<WardHit[]>([])

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => api.wardAt(center.lat, center.lng)
      .then((w) => alive && setWard(w)).catch(() => alive && setWard(undefined)), 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [center])

  useEffect(() => {
    if (!q.trim()) return setHits([])
    const t = setTimeout(() => api.wardSearch(q.trim()).then(setHits).catch(() => setHits([])), 200)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="picker" role="dialog" aria-modal="true" aria-label={t('Pick the pothole’s location')}>
      <div className="picker-top">
        <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><Icon name="close" /></button>
        <div className="picker-search">
          <Icon name="search" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Ward name or number, e.g. Indiranagar, 112')} aria-label={t('Search wards')} />
          {hits.length > 0 && (
            <div className="picker-hits">
              {hits.map((h) => (
                <button key={`${h.corporation}-${h.ward_no}`} className="btn-ghost btn-block" onClick={() => {
                  setQ('')
                  setHits([])
                  setWard(undefined)
                  setCenter({ lat: h.lat, lng: h.lng })
                  mapRef.current?.flyTo({ center: [h.lng, h.lat], zoom: 15, duration: 900 })
                }}>
                  <span>{t('Ward {n}', { n: h.ward_no })} · {official(h.name, h.name_kn)}</span><span className="tiny faint">{h.corporation}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="picker-map">
        <Map
          ref={mapRef}
          initialViewState={{ longitude: center.lng, latitude: center.lat, zoom: start ? 17 : BENGALURU.zoom }}
          mapStyle={OSM_STYLE}
          attributionControl={ATTRIBUTION}
          onMoveEnd={(e) => {
            const lat = e.viewState.latitude, lng = e.viewState.longitude
            setCenter((prev) => (Math.abs(prev.lat - lat) < MOVE_EPS && Math.abs(prev.lng - lng) < MOVE_EPS ? prev : { lat, lng }))
          }}
        />
        <span className="picker-pin" aria-hidden="true"><Icon name="location_on" fill size={44} /></span>
      </div>
      <div className="picker-bottom">
        <div style={{ minWidth: 0 }}>
          <div className="ward-title">
            {ward ? `${t('Ward {n}', { n: ward.ward_no })} · ${official(ward.name, ward.name_kn)}` : ward === null ? t('Outside the GBA area') : t('Finding the ward…')}
          </div>
          <div className="ward-sub">{t('Move the map so the pin is on the pothole. A pinned report needs one more confirmation.')}</div>
        </div>
        <button className="btn-primary btn-lg" disabled={!ward} onClick={() => onPick(center)}>
          <Icon name="check" /> {t('Use this spot')}
        </button>
      </div>
    </div>
  )
}
