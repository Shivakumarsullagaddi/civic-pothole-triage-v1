import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Map, { Layer, Popup, Source, type MapLayerMouseEvent, type MapRef } from 'react-map-gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'
import { api, type IssueDetail, type IssueFeatureCollection, type IssueMRV, type IssueProps, type WardProps } from '../api/client'
import { canEmail, EmailOfficeSheet } from '../components/EmailOffice'
import { DeadlineBar, Icon, SeverityBadge, StatePill, StatusPill, Timeline } from '../components/ui'
import { ago, directionsUrl, dueText, STATUS_COLORS, statusLabel, wardLabel } from '../lib/format'
import { official, t, tk } from '../lib/i18n'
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

type Tab = 'overview' | 'record' | 'history'
type SealCheck = { state: 'idle' | 'busy' | 'ok' | 'bad'; text?: string }

/** One-tap seal check: recompute the record's SHA-256 on the server, show the answer inline. */
function VerifySeal({ sha }: { sha: string }) {
  const [c, setC] = useState<SealCheck>({ state: 'idle' })
  return (
    <span className="seal-check">
      <code className="small">{sha.slice(0, 12)}…</code>
      {c.state === 'idle' && (
        <button className="btn-sm btn-tonal" onClick={async () => {
          setC({ state: 'busy' })
          try {
            const r = await fetch(`/api/v1/records/${sha}/verify`).then((x) => x.json())
            setC(r.intact ? { state: 'ok', text: t('Seal intact: SHA-256 recomputed and matched') } : { state: 'bad', text: t('Seal check failed') })
          } catch { setC({ state: 'bad', text: t('Could not check the seal') }) }
        }}><Icon name="shield" size={16} />{t('Verify seal')}</button>
      )}
      {c.state === 'busy' && <span className="spinner" style={{ width: 16, height: 16 }} />}
      {(c.state === 'ok' || c.state === 'bad') && <span className={`small ${c.state === 'ok' ? 'good' : 'bad'}`}><Icon name={c.state === 'ok' ? 'verified' : 'warning'} size={16} fill /> {c.text}</span>}
    </span>
  )
}

/** The status decides what a passer-by should do next. */
function nextStep(status: string): { label: string; icon: string; tone: string } | null {
  if (status === 'claimed_fixed') return { label: tk('Passing by? Take a photo to verify the fix'), icon: 'verified', tone: 'btn-teal' }
  if (status === 'unverified') return { label: tk('Seen it? Confirm it with a photo'), icon: 'add_a_photo', tone: 'btn-primary' }
  if (['open', 'acknowledged', 'escalated', 'reopened'].includes(status)) return { label: tk('I see it too: add a photo'), icon: 'add_a_photo', tone: 'btn-primary' }
  return null
}

function IssueSheet({ id, seed, onClose, version, tab, setTab }: {
  id: string; seed: (IssueProps & { lat: number; lng: number }) | null; onClose: () => void; version: number
  tab: Tab; setTab: (t: Tab) => void
}) {
  const [issue, setIssue] = useState<IssueDetail | null>(null)
  const [mrv, setMrv] = useState<IssueMRV | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [emailing, setEmailing] = useState(false)
  useEffect(() => {
    setError(null)
    api.issue(id).then(setIssue).catch((e: Error) => setError(e.message))
  }, [id, version])
  useEffect(() => { setIssue(null); setMrv(null) }, [id])
  useEffect(() => {
    api.issueMrv(id).then(setMrv).catch(() => setMrv(null)) // the e-mail draft needs the latest seal too
  }, [id, version])

  // Instant: what the map already knows, then the full detail when it arrives.
  const v = issue ?? (seed ? { ...seed, events: [] } as unknown as IssueDetail : null)
  const step = v ? nextStep(v.status) : null
  const latestSha = mrv?.measure?.length ? mrv.measure[mrv.measure.length - 1].record_sha256 : null
  const shareText = v ? t('Pothole in {where}: {status}, {due}. Track it and its sealed record:', {
    where: wardLabel(v), status: statusLabel(v.status), due: dueText(v.due_at) }) + ` ${window.location.origin}/map?focus=${id}` : ''

  return (
    <aside className="map-sheet" aria-label={t('Pothole details')}>
      <span className="sheet-grip" />
      <div className="spread">
        <div className="row">
          {v && <StatusPill status={v.status} />}
          {v?.severity && <SeverityBadge severity={v.severity} />}
          {v?.overdue && <span className="pill pill-bad"><Icon name="timer_off" />{t('Overdue')}</span>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><Icon name="close" /></button>
      </div>
      {error && !v && <p className="bad small">{error}</p>}
      {!v && !error && <div className="skeleton" style={{ height: 180 }} />}
      {v && (
        <>
          <div>
            <h2>{wardLabel(v)}</h2>
            <p className="small muted">
              {v.corporation ? `${t('{corp} City Corporation', { corp: v.corporation })} · ` : ''}{t('reported {when}', { when: ago(v.opened_at) })} · {v.report_count === 1 ? t('1 report') : t('{n} reports', { n: v.report_count })}
            </p>
          </div>
          <nav className="tabs sheet-tabs" role="tablist">
            {(['overview', 'record', 'history'] as Tab[]).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
                {k === 'overview' ? t('Overview') : k === 'record' ? t('MRV record') : t('History')}
              </button>
            ))}
          </nav>
          <div className="sheet-body">
            {tab === 'overview' && (
              <div className="facts">
                <div><span>{t('Responsible office')}</span><strong className="small">{v.authority_name ?? t('None assigned')}</strong></div>
                <div><span>{t('Deadline')}</span><DeadlineBar opened={v.opened_at} due={v.due_at} overdue={v.overdue} status={v.status} /></div>
                <div><span>{t('Escalation')}</span><strong className="small">{v.escalation_level === 0 ? t('Ward office') : t('Level {n}', { n: v.escalation_level })}</strong></div>
              </div>
            )}
            {tab === 'record' && (
              !mrv ? <div className="skeleton" style={{ height: 160 }} /> : (
                <div className="stack" style={{ gap: 10 }}>
                  <p className="small muted">{t('Every decision on this pothole is sealed. Check any seal yourself: the server recomputes the SHA-256 now.')}</p>
                  {mrv.measure.map((m, k) => (
                    <div key={m.report_ref} className="record-row">
                      <div className="spread">
                        <span className="row" style={{ gap: 6 }}>
                          {m.repair_check === 'verified_fixed'
                            ? <span className="pill pill-good"><Icon name="check_circle" fill />{t('Road clear: repair verified')}</span>
                            : <StatePill state={m.state} />}
                          <span className="tiny faint">{t('Report {n}', { n: k + 1 })} · {ago(m.received_at)}</span>
                        </span>
                        {m.burst_score != null && <span className="small">{Math.round(m.burst_score * 100)}%</span>}
                      </div>
                      {m.record_sha256 && <VerifySeal sha={m.record_sha256} />}
                      <span className="tiny faint">{t('Model')} {m.model_file ?? '—'} · {t('Rules')} {m.rules_version ?? '—'}</span>
                    </div>
                  ))}
                </div>
              )
            )}
            {tab === 'history' && (issue ? <Timeline events={issue.events} showActor={false} /> : <div className="skeleton" style={{ height: 120 }} />)}
          </div>
          <div className="sheet-actions">
            {step && (
              <Link className={`btn ${step.tone} sheet-primary`} to={`/report?target=${id}`}><Icon name={step.icon} size={18} /> {t(step.label)}</Link>
            )}
            <div className="sheet-secondary">
              {canEmail(v.status) && <button onClick={() => setEmailing(true)}><Icon name="mail" size={18} />{t('Email office')}</button>}
              <a className="btn" target="_blank" rel="noreferrer" href={directionsUrl(v.lat, v.lng)}><Icon name="directions" size={18} />{t('Directions')}</a>
              <a className="btn" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}><Icon name="share" size={18} />{t('Share')}</a>
            </div>
          </div>
          {emailing && <EmailOfficeSheet issue={v} sha={latestSha} onClose={() => setEmailing(false)} />}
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
    setWardPick(null)
    setParams({ focus: id }, { replace: !!selectedId }) // opening pushes, so Back closes the sheet
    setSelectedId(id)
    const map = mapRef.current
    map?.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), FOCUS_ZOOM), duration: 1100, padding: sheetPadding(), essential: true })
  }, [setParams, selectedId])

  // Back button / shared link: the URL decides what is open.
  useEffect(() => {
    if (!focus && selectedId) setSelectedId(null)
    else if (focus && focus !== selectedId) setSelectedId(focus)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])
  const tab = (['overview', 'record', 'history'].includes(params.get('tab') ?? '') ? params.get('tab') : 'overview') as Tab
  const seed = useMemo(() => {
    const f = data?.features.find((x) => x.id === selectedId)
    return f ? { ...f.properties, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] } : null
  }, [data, selectedId])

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
      <h1 className="sr-only">{t('Map')}</h1>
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
        <IssueSheet id={selectedId} seed={seed} version={version} tab={tab}
                    setTab={(k) => setParams(k === 'overview' ? { focus: selectedId } : { focus: selectedId, tab: k }, { replace: true })}
                    onClose={() => { setSelectedId(null); setParams({}, { replace: true }) }} />
      )}
    </main>
  )
}
