import './game-status.css'
import { fruitKind, proofPayload, type GameActionLog } from '../server/src/game-proof'
import { adOutcome, type AdResult } from './ad-outcome'

type GameSlug = 'tap' | 'dodge' | 'memory'
type Session = { id: string; actionToken?: string; kinds?: string[] }
type Result = { accepted: boolean; scoreAdded: number; alreadySaved?: boolean }
type RewardResult = { rewarded: boolean; pending?: boolean; bonus?: number; totalScore?: number; reason?: string }
const PRODUCTION_API = 'https://tg-arcade-production.up.railway.app'
const API_TIMEOUT = 8000
export const BALANCE_EVENT = 'arcade-balance'
let balanceRequest: Promise<number> | undefined

type AdController = { show: () => Promise<AdResult>; addEventListener?: (event: string, callback: () => void) => void; removeEventListener?: (event: string, callback: () => void) => void }
type Adsgram = { init: (options: { blockId: string; debug?: boolean }) => AdController }
let adsReady: Promise<Adsgram> | undefined
let adBusy = false
let adController: AdController | undefined
const reportAd = (event: string) => {
  if (import.meta.env.DEV || import.meta.env.VITE_ADSGRAM_DEBUG === 'true') console.info('[AdsGram]', event)
}

class AdError extends Error {}

export const prepareRewardedAd = () => {
  restoreLaunchParams()
  if (!adsReady) adsReady = new Promise<Adsgram>((resolve, reject) => {
    const existing = (window as Window & { Adsgram?: Adsgram }).Adsgram
    if (existing) { resolve(existing); return }
    const previous = document.querySelector<HTMLScriptElement>('script[data-adsgram-sdk]')
    if (previous) {
      previous.addEventListener('load', () => { const sdk = (window as Window & { Adsgram?: Adsgram }).Adsgram; if (sdk) resolve(sdk); else { adsReady = undefined; reject(new AdError('Reklama SDK yuklanmadi.')) } }, { once: true })
      previous.addEventListener('error', () => { adsReady = undefined; previous.remove(); reject(new AdError('Reklama SDK yuklanmadi. Internetni tekshiring.')) }, { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://sad.adsgram.ai/js/sad.min.js'
    script.async = true
    script.dataset.adsgramSdk = 'true'
    script.onload = () => {
      const sdk = (window as Window & { Adsgram?: Adsgram }).Adsgram
      if (sdk) resolve(sdk)
      else { adsReady = undefined; reject(new AdError('Reklama SDK yuklanmadi.')) }
    }
    script.onerror = () => { adsReady = undefined; script.remove(); reject(new AdError('Reklama SDK yuklanmadi. Internetni tekshiring.')) }
    document.head.appendChild(script)
  })
  return adsReady.then((sdk) => {
    const blockId = import.meta.env.VITE_ADSGRAM_BLOCK_ID || '69036'
    const debug = import.meta.env.VITE_ADSGRAM_DEBUG === 'true' || import.meta.env.DEV
    if (!adController) adController = sdk.init({ blockId, debug })
    return adController
  })
}

export const showRewardedAd = (onWatched?: () => void) => {
  return prepareRewardedAd().then((controller) => {
    return new Promise<boolean>((resolve, reject) => {
      let settled = false
      let skipTimer: number | undefined
      let unsuitable = false
      let notified = false
      const notify = () => { if (!notified) { notified = true; onWatched?.() } }
      const rejectAd = (message: string) => reject(new AdError(message))
      const cleanup = () => {
        clearTimeout(timer)
        if (skipTimer !== undefined) clearTimeout(skipTimer)
        controller.removeEventListener?.('onReward', onReward)
        controller.removeEventListener?.('onComplete', onReward)
        controller.removeEventListener?.('onStart', onStart)
        controller.removeEventListener?.('onSkip', onSkip)
        controller.removeEventListener?.('onError', onError)
        controller.removeEventListener?.('onBannerNotFound', onError)
        controller.removeEventListener?.('onNotSuitable', onNotSuitable)
      }
      const finish = (done: boolean) => {
        if (settled) return
        settled = true
        cleanup()
        reportAd(done ? 'rewarded' : 'not rewarded')
        if (done) notify()
        resolve(done)
      }
      const onReward = () => { reportAd('onReward/onComplete'); finish(true) }
      const onStart = () => { reportAd('onStart') }
      const onNotSuitable = () => {
        unsuitable = true
        reportAd('onNotSuitable')
        if (settled) return
        settled = true
        cleanup()
        rejectAd('AdsGram reklama uchun tasdiq bermadi. Birozdan keyin qayta urinib ko‘ring.')
      }
      const onSkip = () => {
        if (settled) return
        reportAd('onSkip')
        if (skipTimer !== undefined) return
        skipTimer = window.setTimeout(() => finish(false), 350)
      }
      const onError = () => {
        if (settled) return
        reportAd('onError/onBannerNotFound/onNotSuitable')
        settled = true
        cleanup()
        rejectAd('Reklama yuklanmadi. Qayta urinib ko‘ring.')
      }
      const timer = window.setTimeout(() => finish(false), 60000)
      controller.addEventListener?.('onReward', onReward)
      controller.addEventListener?.('onComplete', onReward)
      controller.addEventListener?.('onStart', onStart)
      controller.addEventListener?.('onSkip', onSkip)
      controller.addEventListener?.('onError', onError)
      controller.addEventListener?.('onBannerNotFound', onError)
      controller.addEventListener?.('onNotSuitable', onNotSuitable)
      try {
        Promise.resolve(controller.show()).then((result) => {
          const outcome = adOutcome(result)
          reportAd(`show resolved: ${outcome}`)
          if (outcome === 'reward' && !unsuitable) finish(true)
          else if (outcome === 'not-suitable') onNotSuitable()
          else if (outcome === 'error') onError()
          else if (outcome === 'skip') onSkip()
        }, (error: AdResult | Error) => {
          if (error && 'done' in error) {
            const outcome = adOutcome(error)
            reportAd(`show rejected: ${outcome}`)
            if (outcome === 'not-suitable') { onNotSuitable(); return }
            if (outcome === 'reward' && !unsuitable) { finish(true); return }
            if (outcome === 'skip') { onSkip(); return }
          }
          if (error && 'error' in error && error.error && error.description) {
            if (settled) return
            settled = true
            cleanup()
            rejectAd(error.description)
          } else if (error instanceof Error) {
            if (settled) return
            settled = true
            cleanup()
            rejectAd(error.message || 'Reklama yuklanmadi.')
          }
        })
      } catch (error) { if (settled) return; settled = true; cleanup(); rejectAd(error instanceof Error ? error.message : 'Reklama ochilmadi.') }
    })
  })
}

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
  if (error.message.includes('Invalid fruit action')) return 'Meva tekshiruvi xato berdi. Qayta urinib ko‘ring.'
  if (error.message.includes('Actions are too fast')) return 'Harakatlar juda tez yuborildi. Qayta urinib ko‘ring.'
  if (error.message.includes('Invalid action proof')) return 'Raund tekshiruvi xato berdi. Qayta urinib ko‘ring.'
  if (error.message.includes('Turnir tugadi')) return 'Turnir tugadi. Yangi haftada o‘yinni qayta boshlang.'
  if (error.message.includes('Invalid or completed game session')) return 'Bu raund allaqachon yakunlangan.'
  if (error instanceof RequestError && error.status === 404) return 'Serverning yangi versiyasi hali deploy qilinmagan. Birozdan keyin qayta urinib ko‘ring.'
  return 'Ball saqlanmadi. Qayta urinib ko‘ring.'
}

export const rewardErrorMessage = (error: unknown) => {
  if (error instanceof RequestError) {
    if (error.status === 400 || error.status === 403) return error.message
    if (error.status === 404) return 'Serverning yangi versiyasi hali deploy qilinmagan. Birozdan keyin qayta urinib ko‘ring.'
    return 'Bonus hozir saqlanmadi. Qayta urinib ko‘ring.'
  }
  if (error instanceof AdError) return `Reklama xatosi: ${error.message}`
  if (error instanceof Error && error.message.startsWith('Serverga')) return error.message
  if (error instanceof Error && error.message === 'Network error') return 'Internet bilan ulanishda xato. Bonus avtomatik qayta saqlanadi.'
  return 'Bonus hali saqlanmadi. Avtomatik qayta urinilmoqda.'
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

const telegram = () => (window as Window & { Telegram?: { WebApp?: { initData?: string; initDataUnsafe?: { start_param?: string }; platform?: string; version?: string; themeParams?: Record<string, string> } } }).Telegram?.WebApp
const restoreLaunchParams = () => {
  const fromUrl = new URLSearchParams(window.location.hash.slice(1))
  const webApp = telegram()
  const fields = ['tgWebAppData', 'tgWebAppPlatform', 'tgWebAppVersion', 'tgWebAppThemeParams', 'tgWebAppStartParam', 'tgWebAppBotInline', 'tgWebAppShowSettings']
  let stored: Record<string, string> = {}
  try { stored = JSON.parse(sessionStorage.getItem('__telegram__initParams') || '{}') } catch { stored = {} }
  for (const field of fields) {
    const value = fromUrl.get(field)
    if (value) stored[field] = value
  }
  if (webApp?.initData) stored.tgWebAppData = webApp.initData
  if (webApp?.platform) stored.tgWebAppPlatform = webApp.platform
  if (webApp?.version) stored.tgWebAppVersion = webApp.version
  if (webApp?.themeParams) stored.tgWebAppThemeParams = JSON.stringify(webApp.themeParams)
  if (webApp?.initDataUnsafe?.start_param) stored.tgWebAppStartParam = webApp.initDataUnsafe.start_param
  if (stored.tgWebAppData && stored.tgWebAppPlatform && stored.tgWebAppVersion) {
    if (!stored.tgWebAppThemeParams) stored.tgWebAppThemeParams = '{}'
    try { sessionStorage.setItem('__telegram__initParams', JSON.stringify(stored)) } catch { /* The URL remains available to the SDK. */ }
  }
}

const getInitData = () => {
  const fromTelegram = telegram()?.initData
  if (fromTelegram) return fromTelegram
  const params = new URLSearchParams(window.location.hash.slice(1))
  const fragment = params.get('arcadeInitData') || params.get('tgWebAppData')
  if (fragment) {
    sessionStorage.setItem('arcade-init-data', fragment)
    if (params.has('arcadeInitData')) {
      params.delete('arcadeInitData')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${params.size ? `#${params.toString()}` : ''}`)
    }
    return fragment
  }
  return sessionStorage.getItem('arcade-init-data') || ''
}

restoreLaunchParams()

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

const transient = (error: unknown) => !(error instanceof RequestError) || error.status >= 500 || error.status === 429
type PendingScore = { sessionId: string; score: number; durationMs: number; actionsCount: number; actions: GameActionLog[]; proof: string }

async function request(path: string, body?: object, attempt = 0): Promise<any> {
  if (!getInitData()) await waitForTelegram()
  const explicit = import.meta.env.VITE_API_URL
  const configured = (explicit && !(import.meta.env.PROD && /localhost|127\.0\.0\.1/i.test(explicit)) ? explicit : (import.meta.env.PROD ? PRODUCTION_API : 'http://localhost:3000')).replace(/\/+$/, '')
  const base = configured.endsWith('/api') ? configured : `${configured}/api`
  let response: Response
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), API_TIMEOUT)
  try {
    response = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': getInitData() },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: controller.signal,
    })
  } catch (error) {
    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)))
      return request(path, body, attempt + 1)
    }
    throw new Error('Network error')
  } finally {
    clearTimeout(timeout)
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

const setBalance = (value: number) => {
  if (Number.isSafeInteger(value) && value >= 0) window.dispatchEvent(new CustomEvent(BALANCE_EVENT, { detail: value }))
}

export const refreshWeeklyBalance = (force = false): Promise<number> => {
  if (balanceRequest) return force ? balanceRequest.then(() => refreshWeeklyBalance()) : balanceRequest
  const task = request('/auth', {}).then((user) => {
    const value = Number(user.weeklyScore ?? 0)
    setBalance(value)
    return value
  })
  balanceRequest = task
  void task.finally(() => { if (balanceRequest === task) balanceRequest = undefined }).catch(() => undefined)
  return task
}

export function gameClient(slug: GameSlug) {
  let userId: string | null = null
  type Round = { session?: Session; promise?: Promise<Session>; finished?: Promise<Result | undefined>; startTime: number; actions: GameActionLog[]; duration?: number; submitting: boolean; watched?: boolean; reward?: Promise<RewardResult>; claimed?: RewardResult; actionToken?: string; kinds?: string[]; kindsOffset?: number; payload?: Promise<PendingScore> }
  let round: Round | undefined
  const storageKey = `arcade-pending-scores-${slug}`
  const pending = new Map<string, PendingScore>()
  let retryTimer: number | undefined
  const loadPending = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]') as PendingScore[]
      for (const job of saved) pending.set(job.sessionId, job)
    } catch { /* An unavailable browser store must not stop the game. */ }
  }
  const persist = () => {
    try { localStorage.setItem(storageKey, JSON.stringify([...pending.values()])) } catch { /* The in-memory retry remains available. */ }
  }
  const retryPending = async () => {
    for (const job of [...pending.values()]) {
      try {
        const result = await request(`/games/${slug}/finish`, job) as Result
        pending.delete(job.sessionId); persist()
        if (result.accepted && result.scoreAdded > 0) void refreshWeeklyBalance(true).catch(() => undefined)
      } catch (error) {
        if (!transient(error)) console.warn('Game score could not be synced', error)
      }
    }
  }
  const startRetries = () => {
    if (retryTimer !== undefined) return
    loadPending()
    retryTimer = window.setInterval(() => void retryPending(), 5000)
    window.addEventListener('online', () => void retryPending())
    void retryPending()
  }
  const initialize = (current: Round) => {
    const startParam = telegram()?.initDataUnsafe?.start_param || new URLSearchParams(getInitData()).get('start_param') || undefined
    return (async () => {
      if (!userId) {
        const auth = await request('/auth', { startParam })
        userId = auth.id
        setBalance(Number(auth.weeklyScore ?? 0))
      }
      try {
        current.session = await request(`/games/${slug}/start`, { userId }) as Session
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 403) throw error
        userId = null
        const auth = await request('/auth', { startParam })
        userId = auth.id
        setBalance(Number(auth.weeklyScore ?? 0))
        current.session = await request(`/games/${slug}/start`, { userId }) as Session
      }
      current.actionToken = current.session.actionToken
      current.kinds = current.session.kinds
      current.kindsOffset = 0
      return current.session
    })()
  }
  const start = () => {
    startRetries()
    const current: Round = { startTime: performance.now(), actions: [], submitting: false }
    round = current
    current.promise = initialize(current)
    return current.promise
  }
  const claimReward = async (current: Round, score: number): Promise<RewardResult> => {
    const session = current.session ?? await current.promise
    if (!session) return { rewarded: false, pending: true }
    current.duration ??= Math.max(0, Math.round(performance.now() - current.startTime))
    const payload = await gamePayload(current, score)
    const job = { ...payload, provider: 'adsgram', done: true }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await request('/ads/reward', job) as RewardResult
        reportAd(result.rewarded ? 'bonus saved' : 'bonus pending')
        if (result.rewarded) { current.claimed = result; void refreshWeeklyBalance(true).catch(() => undefined) }
        if (result.rewarded || !result.pending || attempt === 2) return result
        await new Promise((resolve) => window.setTimeout(resolve, 2000))
      } catch (error) {
        reportAd(error instanceof RequestError ? `bonus API ${error.status}` : 'bonus network error')
        if (!transient(error) || attempt === 2) throw error
        await new Promise((resolve) => window.setTimeout(resolve, 600))
      }
    }
    return { rewarded: false, pending: true }
  }
  const retryReward = (current: Round, score: number, delay = 5000) => {
    window.setTimeout(() => {
      if (round !== current || !current.watched || current.claimed) return
      void claimReward(current, score).then((result) => {
        if (result.rewarded) window.dispatchEvent(new CustomEvent('arcade-reward', { detail: result }))
        else if (result.pending && delay < 30000) retryReward(current, score, delay * 2)
      }).catch((error) => { if (transient(error) && delay < 30000) retryReward(current, score, delay * 2) })
    }, delay)
  }
  const action = (kind: string, angle?: number) => {
    const current = round
    if (!current) return Promise.resolve()
    current.actions.push({ kind, elapsedMs: Math.max(0, Math.round(performance.now() - current.startTime)), ...(angle !== undefined ? { angle } : {}) })
    return Promise.resolve()
  }
  const kind = (index: number) => {
    const current = round
    if (index === 0) return 'apple'
    if (current?.actionToken) return fruitKind(current.actionToken, index)
    return undefined
  }
  const gamePayload = (current: Round, score: number): Promise<PendingScore> => {
    if (current.payload) return current.payload
    current.payload = (async () => {
      const session = current.session ?? await current.promise
      if (!session?.actionToken) throw new Error('O‘yin sessiyasi tayyor emas.')
      if (!crypto.subtle) throw new Error('O‘yin himoyasi uchun HTTPS kerak.')
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(session.actionToken), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(proofPayload(session.id, current.actions)))
      const proof = Array.from(new Uint8Array(signature), (value) => value.toString(16).padStart(2, '0')).join('')
      return { sessionId: session.id, score, durationMs: current.duration ?? Math.max(0, Math.round(performance.now() - current.startTime)), actionsCount: current.actions.length, actions: current.actions, proof }
    })()
    void current.payload.catch(() => { current.payload = undefined })
    return current.payload
  }
  const save = async (score: number) => {
    const current = round
    if (!current || current.submitting || (!current.session && !current.promise)) return
    current.submitting = true
    current.duration ??= Math.max(0, Math.round(performance.now() - current.startTime))
    try {
      let session = current.session
      if (!session && current.promise) {
        try { session = await current.promise }
        catch (error) {
          if (!transient(error)) throw error
          for (;;) {
            await new Promise((resolve) => window.setTimeout(resolve, 5000))
            try { current.promise = initialize(current); session = await current.promise; break }
            catch (retryError) { if (!transient(retryError)) throw retryError }
          }
        }
      }
      if (!session) return
      const job = await gamePayload(current, score)
      for (;;) {
        try {
          const result = await request(`/games/${slug}/finish`, job) as Result
          pending.delete(session.id); persist()
          if (result.accepted && result.scoreAdded > 0) void refreshWeeklyBalance(true).catch(() => undefined)
          return result
        } catch (error) {
          if (!transient(error)) { pending.delete(session.id); persist(); throw error }
          pending.set(session.id, job); persist()
          await new Promise((resolve) => window.setTimeout(resolve, 5000))
        }
      }
    } finally {
      current.submitting = false
    }
  }
  const finish = (score: number) => {
    const current = round
    if (!current) return Promise.resolve(undefined)
    if (current.finished) return current.finished
    const task = save(score)
    current.finished = task
    void task.catch(() => { if (current.finished === task) current.finished = undefined })
    return task
  }
  const reward = async (score: number, onWatched?: () => void): Promise<RewardResult> => {
    if (score <= 0) return { rewarded: false }
    const current = round
    if (!current) return { rewarded: false }
    if (current.claimed) return current.claimed
    if (current.reward) {
      if (current.watched) onWatched?.()
      return current.reward
    }
    if (adBusy) return { rewarded: false, pending: true }
    current.duration ??= Math.max(0, Math.round(performance.now() - current.startTime))
    const task = (async () => {
      if (!current.watched) {
        adBusy = true
        try { current.watched = await showRewardedAd(() => { current.watched = true; onWatched?.() }) }
        finally { adBusy = false }
      }
      if (!current.watched) return { rewarded: false, reason: 'ad-not-completed' }
      onWatched?.()
      try {
        const result = await claimReward(current, score)
        if (result.pending) retryReward(current, score)
        return result
      }
      catch (error) {
        if (transient(error)) {
          retryReward(current, score)
        }
        throw error
      }
    })()
    current.reward = task
    void task.then((result) => {
      if (!result.rewarded) current.reward = undefined
    }, () => { current.reward = undefined })
    return task
  }
  return { start, action, finish, reward, kind }
}
