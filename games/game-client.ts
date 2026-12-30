import './game-status.css'

type GameSlug = 'tap' | 'dodge' | 'memory'
type Session = { id: string }
type Result = { accepted: boolean; scoreAdded: number; alreadySaved?: boolean }

export const POINT_INTERVAL_MS = 900
export const PIPE_TICK_MS = 25
export const fruitBombChance = (elapsedSeconds: number) => .22 + Math.min(elapsedSeconds / 120, .10)
export const fruitSpawnInterval = (elapsedSeconds: number) => POINT_INTERVAL_MS * (1 - fruitBombChance(elapsedSeconds))
export const pipeSpacing = (speed: number) => speed * (POINT_INTERVAL_MS / PIPE_TICK_MS)

export const gameResultMessage = (result: Result | undefined, score: number) => {
  if (result?.alreadySaved) return 'Bu raund balli allaqachon saqlangan.'
  if (result?.accepted && result.scoreAdded > 0) return `${result.scoreAdded} ball hisobingizga qo‘shildi!`
  if (score) return 'Ball hisoblanmadi: o‘yinni to‘liq yakunlang.'
  return 'Bu raundda ball yig‘ilmadi.'
}

export const gameErrorMessage = (error: Error) => {
  if (error.message.includes('Score exceeds permitted game pace') || error.message.includes('Ball tezligi')) return 'Ball tekshiruvi vaqtincha xato berdi. Qayta urinib ko‘ring.'
  if (error.message.includes('Turnir tugadi')) return 'Turnir tugadi. Yangi haftada o‘yinni qayta boshlang.'
  if (error.message.includes('Invalid or completed game session')) return 'Bu raund allaqachon yakunlangan.'
  return 'Ball saqlanmadi. Qayta urinib ko‘ring.'
}

let audio: AudioContext | undefined

const prepareGameSound = () => {
  try {
    const Audio = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Audio && !audio) audio = new Audio()
  } catch {
    return
  }
}

export const unlockGameSound = () => {
  try {
    prepareGameSound()
    if (!audio) return
    if (audio.state !== 'running' && audio.state !== 'closed') void audio.resume().catch(() => undefined)
  } catch {
    return
  }
}

if (typeof window !== 'undefined') window.setTimeout(prepareGameSound, 0)

export const playGameTone = (type: 'stick' | 'hit' | 'slice' | 'bomb' | 'flap') => {
  unlockGameSound()
  if (!audio) return
  const frequencies = { stick: [420, 180], hit: [90, 45], slice: [720, 280], bomb: [130, 45], flap: [520, 760] }
  const [from, to] = frequencies[type]
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  const now = audio.currentTime
  const duration = type === 'flap' ? .1 : .18
  oscillator.type = type === 'hit' || type === 'bomb' ? 'sawtooth' : type === 'stick' ? 'square' : 'sine'
  oscillator.frequency.setValueAtTime(from, now)
  oscillator.frequency.exponentialRampToValueAtTime(to, now + duration)
  gain.gain.setValueAtTime(type === 'flap' ? .12 : .16, now)
  gain.gain.exponentialRampToValueAtTime(.001, now + duration)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
  oscillator.start(now); oscillator.stop(now + duration)
}

const telegram = () => (window as Window & { Telegram?: { WebApp?: { initData?: string; initDataUnsafe?: { start_param?: string } } } }).Telegram?.WebApp
const getInitData = () => {
  const fromTelegram = telegram()?.initData
  if (fromTelegram) return fromTelegram
  const fragment = new URLSearchParams(window.location.hash.slice(1)).get('arcadeInitData')
  if (fragment) {
    sessionStorage.setItem('arcade-init-data', fragment)
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    return fragment
  }
  return sessionStorage.getItem('arcade-init-data') || ''
}

let telegramReady: Promise<void> | undefined
const waitForTelegram = () => {
  if (telegram() || !document.getElementById('telegram-sdk')) return Promise.resolve()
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

export const hubUrl = import.meta.env.VITE_HUB_URL || 'http://localhost:5173'

class RequestError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

async function request(path: string, body?: object, attempt = 0): Promise<any> {
  if (!getInitData()) await waitForTelegram()
  const configured = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
  const base = configured.endsWith('/api') ? configured : `${configured}/api`
  let response: Response
  try {
    response = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': getInitData() },
    ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch (error) {
    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)))
      return request(path, body, attempt + 1)
    }
    throw error
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    if (attempt < 2 && (response.status >= 500 || response.status === 429)) {
      await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)))
      return request(path, body, attempt + 1)
    }
    throw new RequestError(error?.message || `Server xatosi (${response.status})`, response.status)
  }
  return response.json()
}

export function gameClient(slug: GameSlug) {
  let userId: string | null = null
  type Round = { session?: Session; promise?: Promise<Session>; startTime: number; actions: number; duration?: number; submitting: boolean }
  let round: Round | undefined
  const initialize = (current: Round) => {
    const startParam = telegram()?.initDataUnsafe?.start_param || new URLSearchParams(getInitData()).get('start_param') || undefined
    return (async () => {
      if (!userId) {
        const auth = await request('/auth', { startParam })
        userId = auth.id
      }
      try {
        current.session = await request(`/games/${slug}/start`, { userId }) as Session
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 403) throw error
        userId = null
        const auth = await request('/auth', { startParam })
        userId = auth.id
        current.session = await request(`/games/${slug}/start`, { userId }) as Session
      }
      return current.session
    })()
  }
  const start = () => {
    const current: Round = { startTime: performance.now(), actions: 0, submitting: false }
    round = current
    current.promise = initialize(current)
    return current.promise
  }
  const action = () => { if (round) round.actions += 1 }
  const finish = async (score: number) => {
    const current = round
    if (!current || current.submitting || (!current.session && !current.promise)) return
    if (score === 0) return { accepted: true, scoreAdded: 0 }
    current.submitting = true
    current.duration ??= Math.max(0, Math.round(performance.now() - current.startTime))
    const actions = current.actions
    try {
      let session = current.session
      if (!session && current.promise) {
        try { session = await current.promise }
        catch {
          current.promise = initialize(current)
          session = await current.promise
        }
      }
      if (!session) return
      return await request(`/games/${slug}/finish`, {
        sessionId: session.id, score, durationMs: current.duration, actionsCount: actions,
      }) as Result
    } finally {
      current.submitting = false
    }
  }
  return { start, action, finish }
}
