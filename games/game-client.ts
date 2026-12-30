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

export const hubUrl = import.meta.env.VITE_HUB_URL || 'http://localhost:5173'

async function request(path: string, body?: object) {
  const configured = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
  const base = configured.endsWith('/api') ? configured : `${configured}/api`
  const response = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': getInitData() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || `Server xatosi (${response.status})`)
  }
  return response.json()
}

export function gameClient(slug: GameSlug) {
  let session: Session | null = null
  let sessionPromise: Promise<Session> | null = null
  let userId: string | null = null
  let startTime = 0
  let actions = 0
  let submitting = false
  let finishDuration: number | null = null
  let generation = 0
  const start = () => {
    const currentGeneration = ++generation
    submitting = false
    session = null
    actions = 0
    finishDuration = null
    startTime = performance.now()
    const startParam = telegram()?.initDataUnsafe?.start_param || new URLSearchParams(getInitData()).get('start_param') || undefined
    sessionPromise = (async () => {
      if (!userId) {
        const auth = await request('/auth', { startParam })
        userId = auth.id
      }
      const current = await request(`/games/${slug}/start`, { userId }) as Session
      if (generation === currentGeneration) session = current
      return current
    })()
    return sessionPromise
  }
  const action = () => { actions += 1 }
  const finish = async (score: number) => {
    if (submitting || (!session && !sessionPromise)) return
    submitting = true
    const currentGeneration = generation
    finishDuration ??= Math.max(0, Math.round(performance.now() - startTime))
    try {
      const current = session ?? await sessionPromise
      if (!current) return
      return await request(`/games/${slug}/finish`, {
        sessionId: current.id, score, durationMs: finishDuration, actionsCount: actions,
      }) as Result
    } finally {
      if (generation === currentGeneration) submitting = false
    }
  }
  return { start, action, finish }
}
