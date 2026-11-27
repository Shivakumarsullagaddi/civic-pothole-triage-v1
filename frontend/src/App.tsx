import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import CitizenShell from './citizen/Shell'
import Landing from './citizen/Landing'
import ReportScreen from './citizen/Report'
import { RequireStaff, StaffAuthProvider } from './lib/auth'
import { CitizenAuthProvider } from './lib/citizen'
import { useLang } from './lib/i18n'
import StaffShell from './staff/Shell'
import StaffSignIn from './staff/SignIn'

// The map (MapLibre) and the staff pages load on demand; the report screen loads first.
const MapScreen = lazy(() => import('./citizen/Map'))
const MyReports = lazy(() => import('./citizen/MyReports'))
const LedgerScreen = lazy(() => import('./citizen/Ledger'))
const RecordScreen = lazy(() => import('./citizen/Record'))
const HowItWorks = lazy(() => import('./citizen/HowItWorks'))
const Developers = lazy(() => import('./citizen/Developers'))
const Queue = lazy(() => import('./staff/Queue'))
const Reports = lazy(() => import('./staff/Reports'))
const Appeals = lazy(() => import('./staff/Appeals'))
const Accounts = lazy(() => import('./staff/Accounts'))
const System = lazy(() => import('./staff/System'))

const Loading = () => <div style={{ padding: 24 }}><div className="skeleton" style={{ height: 240 }} /></div>

export default function App() {
  useLang() // the whole app re-renders in the new language
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          {/* Citizen app: mobile-first, optional Google sign-in */}
          <Route element={<CitizenAuthProvider><CitizenShell /></CitizenAuthProvider>}>
            <Route index element={<Landing />} />
            <Route path="report" element={<ReportScreen />} />
            <Route path="developers" element={<Developers />} />
            <Route path="map" element={<MapScreen />} />
            <Route path="mine" element={<MyReports />} />
            <Route path="ledger" element={<LedgerScreen />} />
            <Route path="issue/:id" element={<RecordScreen />} />
            <Route path="how-it-works" element={<HowItWorks />} />
          </Route>

          {/* Staff portal: desktop-first, Firebase email/password (or demo) sign-in */}
          <Route path="staff" element={<StaffAuthProvider><StaffShell /></StaffAuthProvider>}>
            <Route path="login" element={<StaffSignIn />} />
            <Route index element={<RequireStaff><Queue /></RequireStaff>} />
            <Route path="reports" element={<RequireStaff><Reports /></RequireStaff>} />
            <Route path="appeals" element={<RequireStaff><Appeals /></RequireStaff>} />
            <Route path="system" element={<RequireStaff><System /></RequireStaff>} />
            <Route path="accounts" element={<RequireStaff admin><Accounts /></RequireStaff>} />
          </Route>

          {/* Old addresses */}
          <Route path="dashboard" element={<Navigate to="/ledger" replace />} />
          <Route path="login" element={<Navigate to="/staff/login" replace />} />
          <Route path="authority" element={<Navigate to="/staff" replace />} />
          <Route path="admin" element={<Navigate to="/staff/accounts" replace />} />
          <Route path="status" element={<Navigate to="/staff/system" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
