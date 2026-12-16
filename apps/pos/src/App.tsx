import { useState, useEffect } from 'react'
import { Toaster } from 'sonner'
import { LoginPage } from './pages/login'
import { SessionSelectPage } from './pages/session-select'
import { SessionOpenPage } from './pages/session-open'
import { PosTerminalPage } from './pages/pos-terminal'
import { SessionClosePage } from './pages/session-close'
import { useSessionStore } from './stores/session-store'
import { authClient } from './lib/better-auth-client'

type Page = 'login' | 'session-select' | 'session-open' | 'pos' | 'session-close'

export function App() {
  const [page, setPage] = useState<Page>('login')
  const { sessionId } = useSessionStore()
  // Phase 3: signed-in means a BA session cookie and/or a legacy
  // dual-acceptance token. Start 'unknown' so a BA-cookie cashier is
  // not bounced to login before the session check finishes.
  const [signedIn, setSignedIn] = useState<boolean | null>(
    () => (localStorage.getItem('pos_access_token') ? true : null),
  )

  useEffect(() => {
    if (signedIn !== null) return
    let cancelled = false
    authClient.getSession()
      .then(({ data }) => { if (!cancelled) setSignedIn(!!data?.session) })
      .catch(() => { if (!cancelled) setSignedIn(false) })
    return () => { cancelled = true }
  }, [signedIn])

  useEffect(() => {
    if (!signedIn) {
      setPage('login')
      return
    }
    if (sessionId) {
      setPage('pos')
      return
    }
    // No open session: only leave the login page on a cold start. Picking a
    // showroom stores sessionId as '' before the drawer opens, so downgrading
    // unconditionally here would bounce the user straight back to this screen.
    // sessionId === null means the showroom choice itself was cleared (Back),
    // which really must return to the picker.
    setPage((prev) => {
      if (prev === 'login' || prev === 'pos') return 'session-select'
      if (prev === 'session-open' && sessionId === null) return 'session-select'
      return prev
    })
  }, [signedIn, sessionId])

  if (signedIn === null) {
    return <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-400">Loading...</div>
  }

  return (
    <>
      <Toaster position="top-center" />
      {page === 'login' && <LoginPage onSuccess={() => { setSignedIn(true); setPage('session-select') }} />}
      {page === 'session-select' && <SessionSelectPage onSelected={() => setPage('session-open')} />}
      {page === 'session-open' && <SessionOpenPage onOpened={() => setPage('pos')} />}
      {page === 'pos' && <PosTerminalPage onCloseSession={() => setPage('session-close')} />}
      {page === 'session-close' && <SessionClosePage onClosed={() => { localStorage.removeItem('pos_access_token'); authClient.signOut().catch(() => {}); setSignedIn(false); setPage('login') }} />}
    </>
  )
}
