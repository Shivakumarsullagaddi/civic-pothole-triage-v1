import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Map, { Layer, Popup, Source, type MapLayerMouseEvent, type MapRef } from 'react-map-gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'
import { api, type IssueDetail, type IssueFeatureCollection, type WardProps } from '../api/client'
import { DeadlineBar, Icon, SeverityBadge, StatusPill } from '../components/ui'
import { ago, STATUS_COLORS, statusLabel, wardLabel } from '../lib/format'
import { official, t } from '../lib/i18n'
import { useLive } from '../lib/live'
import { BENGALURU, OSM_STYLE } from '../lib/mapStyle'

const FOCUS_ZOOM = 17

const circleColor = ['match', ['get', 'status'], ...Object.entries(STATUS_COLORS).flat(), '#000000'] as unknown as string
const SEV_SCALE = ['match', ['get', 'severity'], 'critical', 1.6, 'high', 1.3, 'medium', 1.1, 1]
const circleRadius = ['interpolate', ['linear'], ['zoom'], 10, ['*', 4, SEV_SCALE], 16, ['*', 10, SEV_SCALE]] as unknown as number
const ringRadius = ['interpolate', ['linear'], ['zoom'], 10, ['*', 9, SEV_SCALE], 16, ['*', 18, SEV_SCALE]] as unknown as number

const FILTERS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'open', label: 'Open', statuses: ['open', 'reopened'] },
  { key: 'escalated', label: 'Escalated', statuses: ['escalated'] },
  { key: 'acknowledged', label: 'Acknowledged', statuses: ['acknowledged'] },
  { key: 'unverified', label: 'Unverified', statuses: ['unverified'] },
  { key: 'claimed_fixed', label: 'Claimed fixed', statuses: ['claimed_fixed'] },
  { key: 'verified_fixed', label: 'Verified fixed', statuses: ['verified_fixed'] },
]
const DEFAULT_ON = new Set(['open', 'escalated', 'acknowledged', 'unverified', 'claimed_fixed'])

function sheetPadding() {
  return window.innerWidth >= 900
    ? { top: 80, bottom: 40, left: 40, right: 440 }
    : { top: 60, bottom: Math.round(window.innerHeight * 0.5), left: 20, right: 20 }
}

function IssueSheet({ id, onClose, version }: { id: string; onClose: () => void; version: number }) {
  const [issue, setIssue] = useState<IssueDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setError(null)
    api.issue(id).then(setIssue).catch((e: Error) => setError(e.message))
  }, [id, version])
  useEffect(() => setIssue(null), [id])

  return (
    <aside className="map-sheet" aria-label={t('Pothole details')}>
      <span className="sheet-grip" />
      <div className="spread">
        <div className="row">
          {issue && <StatusPill status={issue.status} />}
          {issue && <SeverityBadge severity={issue.severity} />}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><Icon name="close" /></button>
      </div>
      {error && <p className="bad small">{error}</p>}
      {!issue && !error && <div className="skeleton" style={{ height: 180 }} />}
      {issue && (
        <>
          <div>
            <h2>{wardLabel(issue)}</h2>
            <p className="small muted">
              {issue.corporation ? `${t('{corp} City Corporation', { corp: issue.corporation })} · ` : ''}{t('reported {when}', { when: ago(issue.opened_at) })} · {issue.report_count === 1 ? t('1 report') : t('{n} reports', { n: issue.report_count })}
            </p>
          </div>
          <div className="facts">
            <div><span>{t('Responsible office')}</span><strong className="small">{issue.authority_name ?? t('None assigned')}</strong></div>
            <div><span>{t('Deadline')}</span><DeadlineBar opened={issue.opened_at} due={issue.due_at} overdue={issue.overdue} status={issue.status} /></div>
            <div><span>{t('Escalation')}</span><strong className="small">{issue.escalation_level === 0 ? t('Ward office') : t('Level {n}', { n: issue.escalation_level })}</strong></div>
          </div>
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
            <Link className="btn btn-primary" to={`/issue/${issue.id}`}><Icon name="verified_user" size={18} /> {t('MRV record')}</Link>
            <a className="btn" target="_blank" rel="noreferrer"
               href={`https://www.openstreetmap.org/directions?to=${issue.lat}%2C${issue.lng}`}><Icon name="directions" size={18} /> {t('Directions')}</a>
          </div>
        </>
      )}
    </aside>
  )
}

export default function MapScreen() {
  const [params, setParams] = useSearchParams()
  const focus = params.get('focus')
  const mapRef = useRef<MapRef>(null)
  const [data, setData] = useState<IssueFeatureCollection | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(focus)
  const [wards, setWards] = useState<GeoJSON.FeatureCollection<GeoJSON.Geometry, WardProps> | null>(null)
  const [showWards, setShowWards] = useState(false)
  const [legend, setLegend] = useState(false) // phones: the legend opens on demand
  const [wardPick, setWardPick] = useState<{ lng: number; lat: number; props: WardProps } | null>(null)
  const [on, setOn] = useState<Set<string>>(() => new Set(DEFAULT_ON))
  const [version, setVersion] = useState(0)

  const load = useCallback(() => {
    api.issues().then((d) => { setData(d); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(() => { load(); setVersion((v) => v + 1) })

  useEffect(() => {
    if (showWards && !wards) api.wards().then(setWards).catch(() => setWards(null))
  }, [showWards, wards])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    data?.features.forEach((f) => (c[f.properties.status] = (c[f.properties.status] ?? 0) + 1))
    return c
  }, [data])
  const visibleStatuses = useMemo(() => FILTERS.filter((f) => on.has(f.key)).flatMap((f) => f.statuses), [on])

  const flyTo = useCallback((id: string, lng: number, lat: number) => {
    setSelectedId(id)
    setWardPick(null)
    setParams({ focus: id }, { replace: true })
    const map = mapRef.current
    map?.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), FOCUS_ZOOM), duration: 1100, padding: sheetPadding(), essential: true })
  }, [setParams])

  // Deep link (?focus=<issue>) once the data is in.
  useEffect(() => {
    if (!data || !focus) return
    const f = data.features.find((x) => x.id === focus)
    if (f) {
      const [lng, lat] = f.geometry.coordinates
      setSelectedId(focus)
      setTimeout(() => mapRef.current?.flyTo({ center: [lng, lat], zoom: FOCUS_ZOOM, duration: 1100, padding: sheetPadding() }), 300)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data === null])

  function onClick(e: MapLayerMouseEvent) {
    const issue = e.features?.find((f) => f.layer.id === 'issues')
    if (issue && issue.geometry.type === 'Point') {
      const [lng, lat] = issue.geometry.coordinates
      return flyTo(String(issue.properties?.id), lng, lat)
    }
    const ward = e.features?.find((f) => f.layer.id === 'ward-fill')
    if (ward) {
      setSelectedId(null)
      setWardPick({ lng: e.lngLat.lng, lat: e.lngLat.lat, props: ward.properties as WardProps })
      return
    }
    setWardPick(null)
  }

  function nearMe() {
    navigator.geolocation?.getCurrentPosition(
      (p) => mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15, duration: 1000 }),
      () => setError(t('Location unavailable')),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const statusFilter = ['in', ['get', 'status'], ['literal', visibleStatuses]] as unknown as boolean
  const selectedFilter = ['==', ['get', 'id'], selectedId ?? ''] as unknown as boolean

  return (
    <main className={`map-page${selectedId ? ' sheet-open' : ''}`}>
      <div className="map-chips fade-x" role="toolbar" aria-label={t('Filter by status')}>
        {FILTERS.map((f) => {
          const n = f.statuses.reduce((s, k) => s + (counts[k] ?? 0), 0)
          const active = on.has(f.key)
          return (
            <button key={f.key} className={`map-chip${active ? ' on' : ''}`} aria-pressed={active}
                    onClick={() => setOn((prev) => { const next = new Set(prev); if (next.has(f.key)) next.delete(f.key); else next.add(f.key); return next })}>
              <span className="pill-dot" style={{ background: STATUS_COLORS[f.statuses[0]] }} />
              {statusLabel(f.key)} <span className="count">{data ? n : '…'}</span>
            </button>
          )
        })}
      </div>
      {error && <div className="map-chips" style={{ top: 60 }}><span className="pill pill-bad">{error}</span></div>}

      <Map
        ref={mapRef}
        initialViewState={BENGALURU}
        mapStyle={OSM_STYLE}
        interactiveLayerIds={showWards ? ['issues', 'ward-fill'] : ['issues']}
        onClick={onClick}
        cursor="pointer"
        attributionControl={{ compact: true }}
      >
        {showWards && wards && (
          <Source id="wards" type="geojson" data={wards}>
            <Layer id="ward-fill" type="fill" paint={{ 'fill-color': '#1d4ed8', 'fill-opacity': 0.04 }} />
            <Layer id="ward-line" type="line" paint={{ 'line-color': '#1d4ed8', 'line-width': 0.8, 'line-opacity': 0.5 }} />
          </Source>
        )}
        {data && (
          <Source id="issues" type="geojson" data={data}>
            <Layer id="issue-ring" type="circle" filter={selectedFilter}
                   paint={{ 'circle-radius': ringRadius, 'circle-color': circleColor, 'circle-opacity': 0.22, 'circle-stroke-width': 2, 'circle-stroke-color': circleColor }} />
            <Layer id="issues" type="circle" filter={statusFilter}
                   paint={{ 'circle-radius': circleRadius, 'circle-color': circleColor, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' }} />
          </Source>
        )}
        {wardPick && (
          <Popup longitude={wardPick.lng} latitude={wardPick.lat} onClose={() => setWardPick(null)} closeOnClick={false} maxWidth="260px">
            <div className="map-pop">
              <div className="map-pop-title">{t('Ward {n}', { n: wardPick.props.ward_no })} · {official(wardPick.props.name, wardPick.props.name_kn)}</div>
              {wardPick.props.name_kn && <div className="small muted">{official(wardPick.props.name_kn, wardPick.props.name)}</div>}
              <div className="small muted">{t('{corp} City Corporation', { corp: wardPick.props.corporation })}</div>
            </div>
          </Popup>
        )}
      </Map>

      <div className={`map-legend${legend ? ' show' : ''}`} aria-label={t('Legend')}>
        {['open', 'escalated', 'acknowledged', 'claimed_fixed', 'verified_fixed', 'unverified'].map((s) => (
          <span key={s}><span className="pill-dot" style={{ background: STATUS_COLORS[s] }} />{statusLabel(s)}</span>
        ))}
        <span className="faint">{t('Bigger pin = more severe')}</span>
      </div>

      <div className="map-fab">
        <button className={`map-legend-btn${legend ? ' btn-tonal' : ''}`} onClick={() => setLegend((v) => !v)} title={t('Legend')} aria-label={t('Legend')} aria-pressed={legend}><Icon name="info" /></button>
        <button onClick={nearMe} title={t('Near me')} aria-label={t('Near me')}><Icon name="my_location" /></button>
        <button onClick={() => setShowWards((v) => !v)} title={t('Ward boundaries')} aria-pressed={showWards}
                className={showWards ? 'btn-tonal' : ''} aria-label={t('Ward boundaries')}><Icon name="layers" /></button>
        <button onClick={() => mapRef.current?.flyTo({ center: [BENGALURU.longitude, BENGALURU.latitude], zoom: BENGALURU.zoom, duration: 900 })}
                title={t('All Bengaluru')} aria-label={t('All Bengaluru')}><Icon name="zoom_out_map" /></button>
      </div>

      {selectedId && (
        <IssueSheet id={selectedId} version={version} onClose={() => { setSelectedId(null); setParams({}, { replace: true }) }} />
      )}
    </main>
  )
}
