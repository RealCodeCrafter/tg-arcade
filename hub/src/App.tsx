import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronRight, CircleDollarSign, Copy, Gamepad2, Home, Send, Share2, Trophy, UserRound, Users, X, Zap,
} from 'lucide-react'
import './App.css'

type Game = {
  slug: string
  title: string
  eyebrow: string
  description: string
  icon: string
  accent: string
  players: string
  path: string
}

type HubUser = { id: string; weeklyScore?: number; rank?: number; firstName?: string; username?: string; gameName?: string | null }

const games: Game[] = [
  { slug: 'tap', title: 'Pichoq Aylana', eyebrow: 'Aniq otish', description: 'Aylanayotgan stolga bo‘sh joyga pichoq ot.', icon: 'knife', accent: '#ff9b40', players: '12.4K', path: import.meta.env.VITE_TAP_URL || 'http://localhost:5174' },
  { slug: 'memory', title: 'Meva Kes', eyebrow: 'Kesish', description: 'Mevalarni barmoq bilan kes, bomba tegmasin.', icon: 'fruit', accent: '#55d99a', players: '6.2K', path: import.meta.env.VITE_MEMORY_URL || 'http://localhost:5176' },
]

const warmGames = () => {
  for (const game of games) {
    const url = new URL(game.path, window.location.href)
    if (url.origin === window.location.origin) continue
    const preconnect = document.createElement('link')
    preconnect.rel = 'preconnect'
    preconnect.href = url.origin
    preconnect.crossOrigin = 'anonymous'
    document.head.appendChild(preconnect)
    const prefetch = document.createElement('link')
    prefetch.rel = 'prefetch'
    prefetch.href = url.href
    document.head.appendChild(prefetch)
  }
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        ready: () => void
        expand: () => void
        HapticFeedback?: {
          notificationOccurred: (type: 'success' | 'error' | 'warning') => void
          impactOccurred: (type: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void
        }
        openLink: (url: string) => void
        openTelegramLink: (url: string) => void
        initData: string
        initDataUnsafe?: { start_param?: string }
        platform?: string
        version?: string
        themeParams?: Record<string, string>
      }
    }
  }
}

const apiBase = (import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://tg-arcade-production.up.railway.app' : 'http://localhost:3000')).replace(/\/+$/, '')
const API_URL = apiBase.endsWith('/api') ? apiBase : `${apiBase}/api`
const OFFICIAL_CHANNEL = 'https://t.me/oynapultop_official'
let gameNavigation = false

let telegramReady: Promise<void> | undefined
const waitForTelegram = () => {
  if (window.Telegram?.WebApp || !document.getElementById('telegram-sdk')) return Promise.resolve()
  if (telegramReady) return telegramReady
  telegramReady = new Promise((resolve) => {
    const sdk = document.getElementById('telegram-sdk')
    const done = () => { clearTimeout(timer); sdk?.removeEventListener('load', done); sdk?.removeEventListener('error', done); resolve() }
    const timer = window.setTimeout(done, 1500)
    sdk?.addEventListener('load', done, { once: true })
    sdk?.addEventListener('error', done, { once: true })
  })
  return telegramReady
}

const apiFetch = async (path: string, options: RequestInit = {}) => {
  if (!['/health', '/tournament', '/leaderboard', '/winners', '/hub/version'].includes(path)) await waitForTelegram()
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      'x-telegram-init-data': window.Telegram?.WebApp?.initData ?? '',
      ...options.headers,
    },
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(data?.message || `API ${response.status}`)
  }
  return response.json()
}

const copyText = async (text: string) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Older Telegram WebViews can expose Clipboard API without granting access.
  }
  const previousFocus = document.activeElement
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  document.body.appendChild(field)
  field.focus()
  field.select()
  field.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    if (previousFocus instanceof HTMLElement) previousFocus.focus()
  }
}

function ReferralActions({ copied, share, copy }: { copied: boolean; share: () => void; copy: () => void }) {
  return (
    <div className="referral-actions">
      <button className="referral-share" onClick={share}><Share2 size={17} /> Do‘stni taklif qilish</button>
      <button className="referral-copy" onClick={copy}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? 'Link nusxalandi!' : 'Linkni nusxalash'}</button>
    </div>
  )
}

function ReferralCard({ stats, bonus, copied, share, copy, error, manualLink }: {
  stats: { invited: number; verified: number; weeklyVerifiedInvites?: number; requiredInvites?: number; prizeEligible?: boolean }; bonus: number; copied: boolean; share: () => void; copy: () => void; error: string; manualLink?: string
}) {
  return (
    <section className="home-invite">
      <div className="invite-money">👥</div>
      <div className="invite-copy">
        <span>DO‘ST TAKLIF QIL — BALL OL</span>
        <h2>Do‘stlarni taklif qil, ko‘proq ball ol</h2>
        <p>Do‘sting havolang orqali kirib, o‘yinlardan birini to‘liq yakunlab kamida 1 ball olsa, sen <strong>+{bonus} ball</strong> olasan. Har bir tasdiqlangan do‘st uchun bonus beriladi.</p>
        <div className="invite-mini-stats">
          <div><strong>{stats.invited}</strong><small>TAKLIF QILINGAN</small></div>
          <div><strong>{stats.verified}</strong><small>TASDIQLANGAN</small></div>
          <div><strong>+{bonus}</strong><small>HAR DO‘ST UCHUN</small></div>
        </div>
        <ReferralActions copied={copied} share={share} copy={copy} />
        {error && <p role="alert">{error}</p>}
        {manualLink && <input className="referral-manual-link" aria-label="Taklif havolasi" value={manualLink} readOnly onFocus={(event) => event.currentTarget.select()} />}
      </div>
    </section>
  )
}

function GameCard({ game, onClick }: { game: Game; onClick: () => void }) {
  return <button className="game-card" onClick={onClick} style={{ '--accent': game.accent } as React.CSSProperties}>
    <div className="game-art">
      <div className="game-orbit orbit-a" />
      <div className="game-orbit orbit-b" />
      <div className={`game-icon game-icon-${game.icon}`}>
        {game.icon === 'knife' && <div className="knife-illustration"><b>🔪</b><i /><i /></div>}
        {game.icon === 'fruit' && <div className="fruit-illustration"><b>🍉</b><i /><i /></div>}
      </div>
      <span className="live-players"><i /> {game.players}</span>
    </div>
    <div className="game-info"><div><small>{game.eyebrow}</small><h3>{game.title}</h3></div><span className="play-button">›</span></div>
    <p>{game.description}</p>
  </button>
}

function App() {
  const telegramWebApp = window.Telegram?.WebApp
  const [activeTab, setActiveTab] = useState<'home' | 'rank' | 'friends' | 'profile'>('home')
  const [seconds, setSeconds] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const [shareError, setShareError] = useState('')
  const [manualCopy, setManualCopy] = useState(false)
  const [apiLeaderboard, setApiLeaderboard] = useState<any[]>([])
  const [apiTournament, setApiTournament] = useState<any>(null)
  const [apiUser, setApiUser] = useState<HubUser | null>(null)
  const [winnerWeeks, setWinnerWeeks] = useState<any[]>([])
  const [selectedWinnerWeek, setSelectedWinnerWeek] = useState('current')
  const [dismissedRollover, setDismissedRollover] = useState(() => localStorage.getItem('rollover-dismissed') ?? '')
  const [referralCode, setReferralCode] = useState('')
  const [referralLink, setReferralLink] = useState('')
  const [referralStats, setReferralStats] = useState({ invited: 0, verified: 0, weeklyVerifiedInvites: 0, requiredInvites: 3, prizeEligible: false })
  const [referralBonus, setReferralBonus] = useState(1000)
  const [apiError, setApiError] = useState('')
  const [restartNotice, setRestartNotice] = useState(false)
  const [gamePicker, setGamePicker] = useState(false)
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [nameBusy, setNameBusy] = useState(false)
  const [nameMessage, setNameMessage] = useState('')
  const [nameError, setNameError] = useState(false)
  const pickerClose = useRef<HTMLButtonElement>(null)
  const tournamentId = useRef('')
  const displayLeaderboard = apiLeaderboard.length
    ? apiLeaderboard.map((player, index) => ({
        rank: player.rank ?? index + 1,
        name: player.gameName || player.firstName || player.username || 'O‘yinchi',
        score: player.score ?? player.totalScore ?? 0,
        avatar: (player.gameName || player.firstName || player.username || 'P').slice(0, 2).toUpperCase(),
      }))
    : []
  const emptyLeader = { rank: 0, name: '', score: 0, avatar: '?' }
  const topLeaders = [emptyLeader, emptyLeader, emptyLeader]
  const podiumLeaders = [topLeaders[1] ?? emptyLeader, topLeaders[0] ?? emptyLeader, topLeaders[2] ?? emptyLeader]
  const personalScore = apiUser?.weeklyScore ?? 0
  const apiPersonalRank = apiUser?.rank ?? (apiUser?.id && apiLeaderboard.length
    ? apiLeaderboard.findIndex((player) => player.id === apiUser.id) + 1
    : -1)
  const personalRank = apiPersonalRank > 0 ? apiPersonalRank : '—'
  const profileName = apiUser?.gameName || apiUser?.firstName || apiUser?.username || 'O‘yinchi'

  useEffect(() => {
    if (!gamePicker) return
    const previous = document.activeElement
    pickerClose.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setGamePicker(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [gamePicker])

  useEffect(() => {
    const ready = () => { window.Telegram?.WebApp?.ready(); window.Telegram?.WebApp?.expand() }
    ready()
    const sdk = document.getElementById('telegram-sdk')
    sdk?.addEventListener('load', ready)
    const warm = window.setTimeout(warmGames, 200)
    return () => { sdk?.removeEventListener('load', ready); window.clearTimeout(warm) }
  }, [])

  useEffect(() => {
    let inFlight = false
    let refreshRequested = false
    let timer: number | undefined
    let versionTimer: number | undefined
    let controller: AbortController | undefined
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer); timer = undefined
      if (versionTimer !== undefined) window.clearInterval(versionTimer); versionTimer = undefined
    }
    const start = () => {
      if (timer === undefined && !document.hidden && !gameNavigation) {
        timer = window.setInterval(() => void load(), 60000)
        versionTimer = window.setInterval(() => void checkVersion(), 15000)
      }
    }
    const changed = (id: string) => {
      if (!id || tournamentId.current === id) return false
      if (tournamentId.current) {
        setApiLeaderboard([]); setApiUser((user) => user ? { ...user, weeklyScore: 0, rank: 0 } : user)
        setSelectedWinnerWeek('current'); setRestartNotice(true)
      }
      tournamentId.current = id
      return true
    }
    const applyClock = (clock: { id: string; startsAt: string; endsAt: string }) => {
      if (!clock?.id || !clock.endsAt || !Number.isFinite(new Date(clock.endsAt).getTime())) return
      setApiTournament((previous: any) => previous?.id === clock.id ? { ...previous, ...clock } : clock)
      setSeconds(Math.max(0, Math.ceil((new Date(clock.endsAt).getTime() - Date.now()) / 1000)))
    }
    const checkVersion = async () => {
      if (document.hidden || gameNavigation) return
      try {
        const version = await apiFetch('/hub/version')
        if (document.hidden || gameNavigation) return
        const hadTournament = Boolean(tournamentId.current)
        const isNew = changed(version.id)
        applyClock(version)
        if (isNew && hadTournament) {
          if (inFlight) refreshRequested = true
          else void load()
        }
      } catch { /* The full state refresh remains available if version polling is unavailable. */ }
    }
    const load = async () => {
      if (inFlight || document.hidden || gameNavigation) return
      inFlight = true
      const request = controller = new AbortController()
      try {
        const state = await apiFetch('/hub/state', {
          method: 'POST', signal: request.signal, body: JSON.stringify({ startParam: window.Telegram?.WebApp?.initDataUnsafe?.start_param }),
        })
        if (document.hidden || gameNavigation) return
        if (tournamentId.current && state.tournament.id !== tournamentId.current && tournamentId.current !== state.user.tournamentId) {
          refreshRequested = true
          return
        }
        changed(state.tournament.id)
        applyClock(state.tournament)
        setReferralCode(state.user.id); setApiUser(state.user)
        setApiTournament(state.tournament); setApiLeaderboard(state.leaderboard); setWinnerWeeks(state.winners)
        setReferralStats({ invited: state.referral.invited ?? 0, verified: state.referral.verifiedInvites ?? 0, weeklyVerifiedInvites: state.referral.weeklyVerifiedInvites ?? 0, requiredInvites: state.referral.requiredInvites ?? 3, prizeEligible: state.referral.prizeEligible ?? false })
        setReferralBonus(state.referral.bonus ?? 1000); setReferralLink(state.referral.link)
        setApiError('')
      } catch {
        if (!request.signal.aborted && !document.hidden && !gameNavigation) setApiError('Ma’lumotlar yuklanmadi. Backend va PostgreSQL ishlayotganini tekshiring.')
      } finally {
        if (controller === request) {
          inFlight = false
          if (refreshRequested && !document.hidden && !gameNavigation) { refreshRequested = false; void load() }
        }
      }
    }
    const onFocus = () => { if (!document.hidden && !gameNavigation) { start(); void checkVersion(); void load() } }
    const onVisibility = () => {
      if (document.hidden) { stop(); controller?.abort(); inFlight = false }
      else onFocus()
    }
    const onPageHide = () => { stop(); controller?.abort(); inFlight = false }
    const onPageShow = () => { gameNavigation = false; onFocus() }
    gameNavigation = false
    start(); void checkVersion(); void load()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => { stop(); controller?.abort(); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', onPageHide); window.removeEventListener('pageshow', onPageShow) }
  }, [])

  useEffect(() => {
    if (!restartNotice) return
    const timer = window.setTimeout(() => setRestartNotice(false), 7000)
    return () => window.clearTimeout(timer)
  }, [restartNotice])

  useEffect(() => {
    if (!apiTournament?.endsAt) return
    const remaining = Math.max(0, Math.ceil((new Date(apiTournament.endsAt).getTime() - Date.now()) / 1000))
    setSeconds(remaining)
  }, [apiTournament])

  useEffect(() => {
    if (!apiTournament?.endsAt) return
    const timer = window.setInterval(() => {
      setSeconds(Math.max(0, Math.ceil((new Date(apiTournament.endsAt).getTime() - Date.now()) / 1000)))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [apiTournament?.endsAt])

  const countdown = useMemo(() => {
    if (seconds === null) return ['--', '--', '--', '--']
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const secs = seconds % 60
    return [days, hours, minutes, secs].map((value) => String(value).padStart(2, '0'))
  }, [seconds])

  const currentWeekWinners = [1, 2, 3].map((place) => ({
    place,
    name: '?',
    avatar: '?',
    score: 0,
    pending: true,
  }))
  const selectedWeek = selectedWinnerWeek === 'current'
    ? { weekLabel: 'Joriy hafta', winners: currentWeekWinners, status: 'current' }
    : winnerWeeks.find((week) => week.id === selectedWinnerWeek)
  const rolloverNotice = apiTournament?.rolloverNotice
  const showRolloverNotice = rolloverNotice && dismissedRollover !== rolloverNotice.previousId

  const share = () => {
    setShareError('')
    setManualCopy(false)
    if (!referralCode || !referralLink) {
      setShareError('Havola tayyor emas. Qayta urinib ko‘ring.')
      return
    }
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referralLink)}`
    try {
      if (telegramWebApp?.openTelegramLink) telegramWebApp.openTelegramLink(shareUrl)
      else if (telegramWebApp?.openLink) telegramWebApp.openLink(shareUrl)
      else {
        const opened = window.open(shareUrl, '_blank')
        if (opened) opened.opener = null
        else setShareError('Telegram ochilmadi. Brauzerda yangi oynani ruxsat bering yoki linkni nusxalang.')
      }
      telegramWebApp?.HapticFeedback?.notificationOccurred('success')
    } catch {
      setShareError('Telegram ochilmadi. Qayta urinib ko‘ring.')
    }
  }

  const openChannel = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (window.Telegram?.WebApp?.openTelegramLink) {
      event.preventDefault()
      window.Telegram.WebApp.openTelegramLink(OFFICIAL_CHANNEL)
    } else if (window.Telegram?.WebApp?.openLink) {
      event.preventDefault()
      window.Telegram.WebApp.openLink(OFFICIAL_CHANNEL)
    }
  }

  const copy = async () => {
    setShareError('')
    setManualCopy(false)
    if (!referralCode || !referralLink) {
      setShareError('Havola tayyor emas. Qayta urinib ko‘ring.')
      return
    }
    if (await copyText(referralLink)) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } else {
      setManualCopy(true)
      setShareError('Avtomatik nusxalanmadi. Havolani belgilang va qo‘lda nusxalang.')
    }
  }

  const openGame = (game: Game) => {
    gameNavigation = true
    window.dispatchEvent(new Event('pagehide'))
    telegramWebApp?.HapticFeedback?.impactOccurred('medium')
    const url = new URL(game.path, window.location.href)
    const webApp = window.Telegram?.WebApp
    const current = new URLSearchParams(window.location.hash.slice(1))
    const params = new URLSearchParams()
    for (const key of ['tgWebAppData', 'tgWebAppPlatform', 'tgWebAppVersion', 'tgWebAppThemeParams', 'tgWebAppStartParam', 'tgWebAppBotInline', 'tgWebAppShowSettings']) {
      const value = current.get(key)
      if (value) params.set(key, value)
    }
    if (webApp?.initData) {
      params.set('arcadeInitData', webApp.initData)
      params.set('tgWebAppData', webApp.initData)
      if (webApp.platform) params.set('tgWebAppPlatform', webApp.platform)
      if (webApp.version) params.set('tgWebAppVersion', webApp.version)
      if (webApp.themeParams) params.set('tgWebAppThemeParams', JSON.stringify(webApp.themeParams))
      if (webApp.initDataUnsafe?.start_param) params.set('tgWebAppStartParam', webApp.initDataUnsafe.start_param)
    }
    if (params.size) url.hash = params.toString()
    window.location.href = url.toString()
  }

  const saveName = async () => {
    if (nameBusy || !apiUser) return
    setNameBusy(true); setNameMessage(''); setNameError(false)
    try {
      const result = await apiFetch('/profile/name', { method: 'POST', body: JSON.stringify({ gameName: nameDraft ?? apiUser.gameName ?? '' }) })
      setApiUser({ ...apiUser, gameName: result.gameName })
      setNameDraft(null); setNameMessage('O‘yin nomi saqlandi!')
      setApiLeaderboard((players) => players.map((player) => player.id === apiUser.id ? { ...player, gameName: result.gameName } : player))
    } catch (error) {
      setNameError(true); setNameMessage(error instanceof Error ? error.message : 'Nom saqlanmadi. Qayta urinib ko‘ring.')
    } finally { setNameBusy(false) }
  }

  return (
    <main className="app-shell">
      <div className="aurora aurora-one" />
      <div className="aurora aurora-two" />

      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><CircleDollarSign size={21} strokeWidth={2.2} /></div>
          <div><span>O‘yna Pul Top</span><small>O‘YIN • BALL • SOVRIN</small></div>
        </div>
        <button className="profile-area" aria-label="Profil va jami ball" onClick={() => setActiveTab('profile')}>
          <span className="profile"><span className="online-dot" /><span className="avatar">{(apiUser?.gameName || apiUser?.firstName || apiUser?.username || 'V').slice(0, 1).toUpperCase()}</span></span>
          <span className="header-balance"><strong data-digits={apiUser ? String(personalScore).length : 0}>{apiUser ? personalScore.toLocaleString('uz-UZ') : '—'}</strong><span>ball</span></span>
        </button>
      </header>
      {restartNotice && <div className="restart-notice" role="status">Yangi hafta boshlandi! Barcha haftalik ballar 0 dan.</div>}

      {gamePicker && <div className="game-picker-overlay" onClick={() => setGamePicker(false)}>
        <section className="game-picker" role="dialog" aria-modal="true" aria-labelledby="game-picker-title" onClick={(event) => event.stopPropagation()}>
          <button ref={pickerClose} className="game-picker-close" aria-label="O‘yin tanlashni yopish" onClick={() => setGamePicker(false)}><X size={20} /></button>
          <span className="game-picker-mark"><Gamepad2 size={27} /></span>
          <span className="game-picker-kicker">O‘YNA • BALL YIG‘</span>
          <h2 id="game-picker-title">Qaysi o‘yinni tanlaysan?</h2>
          <p>O‘yinlardan birini tanla va ball yig‘ishni boshlа.</p>
          <div className="games-grid">{games.map((game) => <GameCard key={game.slug} game={game} onClick={() => openGame(game)} />)}</div>
        </section>
      </div>}

      {showRolloverNotice && (
        <div className="rollover-overlay">
          <div className="rollover-modal" role="dialog" aria-modal="true" aria-labelledby="rollover-title">
            <div className="rollover-trophy">🏆</div>
            <span>YANGI HAFTA</span>
            <h2 id="rollover-title">Yangi hafta boshlandi!</h2>
            <p>Yangi haftada hammaning balli 0 dan boshlanadi. Oldingi hafta g‘oliblari aniqlandi.</p>
            <div className="rollover-details">
              <div><strong>0</strong><small>Joriy hafta balli</small></div>
              <div><strong>2</strong><small>O‘yin turi</small></div>
              <div><strong>TOP-3</strong><small>Yangi sovrin</small></div>
            </div>
            <button onClick={() => {
              setDismissedRollover(rolloverNotice.previousId)
              localStorage.setItem('rollover-dismissed', rolloverNotice.previousId)
            }}>O‘ynashni boshlash</button>
          </div>
        </div>
      )}

      {activeTab === 'home' && (
        <section className="content">
          <section className="tournament-card">
            <div className="tournament-glow" />
            <div className="tournament-head">
              <div>
                <h1>{apiTournament?.title || 'O‘yna Pul Top'} <em>Haftalik Kubogi</em></h1>
              </div>
              <Trophy className="trophy" size={42} strokeWidth={1.4} />
            </div>

            <div className="timer" aria-label="Tournament countdown">
              {countdown.map((value, index) => (
                <div className="timer-unit" key={index}>
                  <strong>{value}</strong><small>{['KUN', 'SOAT', 'DAQIQA', 'SONIYA'][index]}</small>
                  {index < 3 && <b>:</b>}
                </div>
              ))}
            </div>

            <div className="prize-row podium">
              <div className="podium-place second">
                <strong>100 000 <b>so‘m</b></strong>
                <div className="podium-base">
                  <span className="place-badge">2</span>
                  <div className="podium-leader">
                    <span>{podiumLeaders[0].avatar}</span>
                    <div><b>{podiumLeaders[0].name ? `@${podiumLeaders[0].name.toLowerCase().replace(/\s+/g, '_')}` : 'Hali aniqlanmadi'}</b><small>{podiumLeaders[0].name ? `${podiumLeaders[0].score.toLocaleString()} ball` : 'Vaqt tugagach'}</small></div>
                  </div>
                </div>
              </div>
              <div className="podium-place first">
                <strong>200 000 <b>so‘m</b></strong>
                <div className="podium-base">
                  <span className="place-badge">1</span>
                  <div className="podium-leader">
                    <span>{podiumLeaders[1].avatar}</span>
                    <div><b>{podiumLeaders[1].name ? `@${podiumLeaders[1].name.toLowerCase().replace(/\s+/g, '_')}` : 'Hali aniqlanmadi'}</b><small>{podiumLeaders[1].name ? `${podiumLeaders[1].score.toLocaleString()} ball` : 'Vaqt tugagach'}</small></div>
                  </div>
                </div>
              </div>
              <div className="podium-place third">
                <strong>Telegram <b>Premium</b></strong>
                <div className="podium-base">
                  <span className="place-badge">3</span>
                  <div className="podium-leader">
                    <span>{podiumLeaders[2].avatar}</span>
                    <div><b>{podiumLeaders[2].name ? `@${podiumLeaders[2].name.toLowerCase().replace(/\s+/g, '_')}` : 'Hali aniqlanmadi'}</b><small>{podiumLeaders[2].name ? `${podiumLeaders[2].score.toLocaleString()} ball` : 'Vaqt tugagach'}</small></div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="section-heading">
            <div><span className="section-kicker">O‘YNA • BALL YIG‘</span><h2>Qaysi o‘yinni tanlaysan?</h2></div>
            <button className="view-all">Hammasi <span>›</span></button>
          </section>

          <div className="games-grid">
            {games.map((game) => <GameCard key={game.slug} game={game} onClick={() => openGame(game)} />)}
          </div>

          <a className="official-channel" href={OFFICIAL_CHANNEL} target="_blank" rel="noopener noreferrer" onClick={openChannel}>
            <span className="official-channel-icon"><Send size={23} /></span>
            <span className="official-channel-copy"><span>RASMIY KANAL</span><strong>O‘yna Pul Top | Rasmiy kanal</strong><small>G‘oliblar, to‘lovlar va e’lonlar shu yerda.</small></span>
            <ChevronRight size={20} className="official-channel-arrow" />
          </a>

          <section className="how-card">
            <span className="section-kicker">PUL QANDAY YUTILADI?</span>
            <h2>3 qadam — 1 sovrin</h2>
            <div className="how-grid">
              <div><b>1</b><strong>O‘yin o‘yna va ball yig‘</strong><small>Pichoq Aylana yoki Meva Kesni tanla. Har muvaffaqiyatli harakat 1 ball.</small></div>
              <div><b>2</b><strong>Kamida 3 do‘stni taklif qil</strong><small>Do‘stlaring shu haftada o‘yinni yakunlab kamida 1 ball olishi kerak. Har tasdiqlangan do‘st uchun +1 000 ball.</small></div>
              <div><b>3</b><strong>Sovrin ol</strong><small>Hafta yakunida 1-o‘rin 200 000 so‘m, 2-o‘rin 100 000 so‘m, 3-o‘rin Telegram Premium. Pul sovrinini olish uchun 3 tasdiqlangan do‘st shart.</small></div>
            </div>
            <p className="prize-progress">{referralStats.prizeEligible ? '✅ Sovrin sharti bajarildi: 3 ta do‘st tasdiqlandi.' : `Sovrin uchun: ${referralStats.weeklyVerifiedInvites}/3 tasdiqlangan do‘st.`}</p>
          </section>

          <ReferralCard stats={referralStats} bonus={referralBonus} copied={copied} share={share} copy={() => void copy()} error={shareError} manualLink={manualCopy ? referralLink : undefined} />

          {apiError && <div className="api-error">{apiError}</div>}

          <section className="leader-card">
            <div className="leader-head">
              <div><span className="section-kicker">HAFTALIK REYTING</span><h2>Eng yaxshi o‘yinchilar</h2></div>
              <button onClick={() => setActiveTab('rank')}>G‘oliblar</button>
            </div>
            <div className="leader-list">
              {displayLeaderboard.length === 0 && <div className="empty-ranking">Hozircha joriy haftada ball yig‘gan o‘yinchi yo‘q.</div>}
              {displayLeaderboard.slice(0, 10).map((player) => (
                <div className="leader-row" key={player.rank}>
                  <span className={`rank rank-${player.rank}`}>{player.rank}</span>
                  <span className="rank-avatar">{player.avatar}</span>
                  <strong>{player.name}</strong>
                  <span className="leader-score"><Zap size={12} fill="currentColor" /> {player.score.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </section>
        </section>
      )}

      {activeTab === 'rank' && (
        <section className="content tab-page">
          <div className="page-title"><Trophy /><div><span>HAFTALIK</span><h1>G‘oliblar</h1></div></div>
          <div className="week-tabs">
            <button className={selectedWinnerWeek === 'current' ? 'active' : ''} onClick={() => setSelectedWinnerWeek('current')}>Joriy hafta</button>
            {winnerWeeks.map((week) => (
              <button key={week.id} className={selectedWinnerWeek === week.id ? 'active' : ''} onClick={() => setSelectedWinnerWeek(week.id)}>{week.weekLabel}</button>
            ))}
          </div>
          {selectedWeek && (
            <div className="winner-showcase">
              <div className="winner-showcase-head">
                <span>{selectedWeek.weekLabel}</span>
                <h2>{selectedWeek.status === 'current' ? 'Joriy hafta TOP-3' : 'Hafta g‘oliblari'}</h2>
                <p>{selectedWeek.status === 'current' ? 'Vaqt tugagach TOP-3 g‘oliblar aniqlanadi.' : 'G‘oliblar aniqlandi.'}</p>
              </div>
              {selectedWeek.winners.length === 0 && <div className="empty-ranking">Hozircha joriy haftada ball yo‘q.</div>}
              {selectedWeek.winners.map((winner: any) => (
                <div className={`winner-row place-${winner.place}`} key={winner.place}>
                  <span className="winner-place">{winner.place}</span>
                  <span className="winner-avatar">{winner.avatar}</span>
                  <div>
                    <strong>{winner.pending ? 'Hali aniqlanmadi' : `@${winner.name.toLowerCase().replace(/\s+/g, '_')}`}</strong>
                    <small>{winner.pending ? 'Vaqt tugagach aniqlanadi' : `${winner.score.toLocaleString()} ball${winner.prizeEligible === false ? ' • Sovrin sharti bajarilmagan' : ''}`}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'friends' && (
        <section className="content tab-page">
          <ReferralCard stats={referralStats} bonus={referralBonus} copied={copied} share={share} copy={() => void copy()} error={shareError} manualLink={manualCopy ? referralLink : undefined} />
        </section>
      )}

      {activeTab === 'profile' && (
        <section className="content tab-page profile-page">
          <div className="profile-hero">
            <div className="profile-big-avatar">{(apiUser?.gameName || apiUser?.firstName || apiUser?.username || 'P').slice(0, 2).toUpperCase()}</div>
            <h1>{profileName}</h1>
            <p>{apiUser?.username ? `Telegram: @${apiUser.username}` : 'Telegram profilingizga bog‘langan'}</p>
          </div>
          <form className="profile-name" onSubmit={(event) => { event.preventDefault(); void saveName() }}>
            <label htmlFor="game-name">O‘yin nomi</label>
            <p>Reytingda shu nom ko‘rinadi. Har bir nom faqat bitta foydalanuvchiga tegishli.</p>
            <input id="game-name" value={nameDraft ?? apiUser?.gameName ?? ''} onChange={(event) => { setNameDraft(event.target.value); setNameMessage(''); setNameError(false) }} placeholder="Masalan: Champion" minLength={3} maxLength={20} required autoComplete="off" spellCheck={false} />
            <small>3–20 belgi: harf, raqam, _ yoki -.</small>
            <button type="submit" disabled={nameBusy || !apiUser}>{nameBusy ? 'Saqlanmoqda…' : 'Nomni saqlash'}</button>
            {nameMessage && <span className={nameError ? 'name-error' : 'name-success'} role={nameError ? 'alert' : 'status'}>{nameMessage}</span>}
          </form>
          <div className="profile-stats">
            <div><strong>{personalScore.toLocaleString()}</strong><small>Ball</small></div>
            <div><strong>{personalRank}</strong><small>O‘rin</small></div>
            <div><strong>{referralStats.verified}</strong><small>Tasdiqlangan do‘st</small></div>
          </div>
          <button className="profile-play" onClick={() => openGame(games[0])}><Gamepad2 /> O‘ynash va ball yig‘ish</button>
        </section>
      )}

      <nav className="bottom-nav">
        <button className={activeTab === 'home' ? 'active' : ''} onClick={() => setActiveTab('home')}><Home /><span>Bosh sahifa</span></button>
        <button className={activeTab === 'rank' ? 'active' : ''} onClick={() => setActiveTab('rank')}><Trophy /><span>G‘oliblar</span></button>
        <button className="nav-play" onClick={() => setGamePicker(true)} aria-label="O‘yin tanlash" aria-haspopup="dialog" aria-expanded={gamePicker}><Gamepad2 /></button>
        <button className={activeTab === 'friends' ? 'active' : ''} onClick={() => setActiveTab('friends')}><Users /><span>Do‘stlar</span></button>
        <button className={activeTab === 'profile' ? 'active' : ''} onClick={() => setActiveTab('profile')}><UserRound /><span>Profil</span></button>
      </nav>
    </main>
  )
}

export default App
