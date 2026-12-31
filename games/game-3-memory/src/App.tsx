import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Volume2 } from 'lucide-react'
import './App.css'
import { BALANCE_EVENT, fruitBombChance, fruitSpawnInterval, gameClient, gameErrorMessage, gameResultMessage, hubUrl, playGameTone, prepareRewardedAd, refreshWeeklyBalance, rewardErrorMessage, unlockGameSound } from '../../game-client'

type Fruit = { id: number; x: number; drift: number; spin: number; duration: number; expiresAt: number; kind: 'apple' | 'orange' | 'watermelon' | 'bomb'; emoji: string }

const fruitChoices = ['apple', 'orange', 'watermelon'] as const
const emojis = { apple: '🍎', orange: '🍊', watermelon: '🍉', bomb: '💣' }

const createFruit = (id: number, now: number, elapsed: number, first = false, expectedKind?: string): Fruit => {
  const kind: Fruit['kind'] = !first && Math.random() < fruitBombChance(elapsed) ? 'bomb' : fruitChoices.find((value) => value === expectedKind) ?? 'apple'
  const x = 13 + Math.random() * 74
  const maxDrift = Math.min(13, x - 6, 94 - x)
  const drift = (Math.random() < .5 ? -1 : 1) * (3 + Math.random() * (maxDrift - 3))
  const duration = first ? 2400 : Math.max(1000, 1800 - elapsed * 15)
  return { id, x, drift, spin: (Math.random() < .5 ? -1 : 1) * (160 + Math.random() * 140), duration, expiresAt: now + duration, kind, emoji: emojis[kind] }
}

const intersectsFruit = (from: { x: number; y: number }, to: { x: number; y: number }, rect: DOMRect) => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = dx * dx + dy * dy
  const centerX = rect.x + rect.width / 2
  const centerY = rect.y + rect.height / 2
  const position = length ? Math.max(0, Math.min(1, ((centerX - from.x) * dx + (centerY - from.y) * dy) / length)) : 0
  return Math.abs(from.x + dx * position - centerX) <= rect.width / 2 && Math.abs(from.y + dy * position - centerY) <= rect.height / 2
}

export default function App() {
  const [started, setStarted] = useState(false)
  const [finished, setFinished] = useState(false)
  const [score, setScore] = useState(0)
  const [combo, setCombo] = useState(0)
  const [objects, setObjects] = useState<Fruit[]>([])
  const [balance, setBalance] = useState<number | null>(null)
  const [cursor, setCursor] = useState({ x: 200, y: 250 })
  const [sliced, setSliced] = useState<{ x: number; y: number; emoji: string } | null>(null)
  const [endReason, setEndReason] = useState<'bomb' | 'miss'>('bomb')
  const [saveStatus, setSaveStatus] = useState('')
  const [saveError, setSaveError] = useState(false)
  const [rewardStatus, setRewardStatus] = useState('')
  const [rewardBusy, setRewardBusy] = useState(false)
  const [rewardedScore, setRewardedScore] = useState(0)
  const [celebration, setCelebration] = useState(false)
  const [rewardPending, setRewardPending] = useState(false)
  useEffect(() => { void prepareRewardedAd().catch(() => undefined) }, [])
  useEffect(() => {
    const update = (event: Event) => setBalance((event as CustomEvent<number>).detail)
    const refresh = () => { if (!document.hidden) void refreshWeeklyBalance(true).catch(() => undefined) }
    window.addEventListener(BALANCE_EVENT, update)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    void refreshWeeklyBalance().catch(() => undefined)
    return () => { window.removeEventListener(BALANCE_EVENT, update); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [])
  useEffect(() => {
    if (!celebration || rewardPending) return
    const timer = window.setTimeout(() => setCelebration(false), 3000)
    return () => window.clearTimeout(timer)
  }, [celebration, rewardPending])
  useEffect(() => {
    const rewarded = (event: Event) => {
      const result = (event as CustomEvent<{ totalScore?: number }>).detail
      if (!result.totalScore) return
      setRewardedScore(result.totalScore)
      setRewardStatus('10x ball qo‘shildi!'); setRewardBusy(false); setRewardPending(false); setCelebration(true)
    }
    window.addEventListener('arcade-reward', rewarded)
    return () => window.removeEventListener('arcade-reward', rewarded)
  }, [])
  const client = useRef(gameClient('memory'))
  const nextId = useRef(0)
  const round = useRef(0)
  const running = useRef(false)
  const startedAt = useRef(0)
  const nextSpawn = useRef(0)
  const liveObjects = useRef<Fruit[]>([])
  const scoreRef = useRef(0)
  const comboRef = useRef(0)
  const pointerActive = useRef(false)
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const watchAd = async () => {
    if (rewardBusy) return
    const token = round.current
    let watched = false
    setRewardBusy(true); setRewardStatus('')
    try {
      const result = await client.current.reward(score, () => { if (token === round.current) { watched = true; setRewardStatus('Ball tasdiqlanmoqda…'); setRewardPending(true); setCelebration(true) } })
      if (token !== round.current) return
      if (result.rewarded) {
        const total = result.totalScore ?? score * 10
        setRewardedScore(total)
        setRewardStatus('10x ball qo‘shildi!'); setRewardPending(false); setCelebration(true)
      }
      else { setRewardStatus(result.pending ? 'Reklama tasdiqlanmoqda. Bonus avtomatik tekshiriladi.' : 'Reklama to‘liq ko‘rilmadi.'); if (!result.pending) setCelebration(false) }
    } catch (error) {
      if (token === round.current) { setRewardStatus(rewardErrorMessage(error)); if (!watched) setCelebration(false) }
    } finally { if (token === round.current) setRewardBusy(false) }
  }

  const setLiveObjects = (value: Fruit[]) => {
    liveObjects.current = value
    setObjects(value)
  }

  const finish = (value: number) => {
    const token = round.current
    setSaveStatus('Ball saqlanmoqda…'); setSaveError(false)
    void client.current.finish(value).then((result) => {
      if (token !== round.current) return
      setSaveStatus(gameResultMessage(result, value))
    }).catch((error: Error) => { if (token !== round.current) return; setSaveStatus(gameErrorMessage(error)); setSaveError(true) })
  }

  const endGame = (reason: 'bomb' | 'miss') => {
    if (!running.current) return
    running.current = false
    pointerActive.current = false; lastPointer.current = null
    setStarted(false); setFinished(true); setEndReason(reason)
    finish(scoreRef.current)
  }

  useEffect(() => {
    const release = () => { pointerActive.current = false; lastPointer.current = null }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => { window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release) }
  }, [])

  useEffect(() => {
    if (!started) return
    const currentRound = round.current
    const timer = window.setInterval(() => {
      if (!running.current || currentRound !== round.current) return
      const now = performance.now()
      const elapsed = (now - startedAt.current) / 1000
      const remaining = liveObjects.current.filter((fruit) => fruit.expiresAt > now)
      const missed = liveObjects.current.filter((fruit) => fruit.expiresAt <= now && fruit.kind !== 'bomb').length
      if (missed) {
        comboRef.current = 0
        setCombo(0); setLiveObjects([])
        endGame('miss')
        return
      }
      if (now >= nextSpawn.current) {
        const expected = client.current.kind(scoreRef.current)
        if (!expected) return
        if (remaining.some((fruit) => fruit.kind !== 'bomb')) return
        remaining.push(createFruit(nextId.current++, now, elapsed, false, expected))
        nextSpawn.current = now + fruitSpawnInterval(elapsed)
      }
      if (remaining.length !== liveObjects.current.length) setLiveObjects(remaining)
    }, 65)
    return () => window.clearInterval(timer)
  }, [started])

  const slice = (fruit: Fruit, x: number, y: number) => {
    if (!running.current || !liveObjects.current.some((item) => item.id === fruit.id)) return
    setLiveObjects(liveObjects.current.filter((item) => item.id !== fruit.id))
    if (fruit.kind === 'bomb') {
      playGameTone('bomb')
      endGame('bomb')
      return
    }
    nextSpawn.current = Math.max(nextSpawn.current, performance.now() + 500)
    void client.current.action(fruit.kind)?.catch(() => undefined)
    setSliced({ x, y, emoji: fruit.emoji })
    window.setTimeout(() => setSliced(null), 320)
    comboRef.current += 1
    scoreRef.current += 1
    setCombo(comboRef.current); setScore(scoreRef.current)
    playGameTone('slice')
  }

  const pointerSlice = (event: React.PointerEvent<HTMLElement>) => {
    if (!running.current) return
    const arena = document.querySelector<HTMLElement>('.fruit-arena')
    const rect = arena?.getBoundingClientRect()
    if (!rect) return
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    setCursor(point)
    if (event.type === 'pointerdown') {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      pointerActive.current = true; lastPointer.current = point
    } else {
      if (event.pointerType !== 'mouse' && !pointerActive.current) return
      if (lastPointer.current && Math.hypot(point.x - lastPointer.current.x, point.y - lastPointer.current.y) < 3) return
    }
    const from = { x: (lastPointer.current?.x ?? point.x) + rect.left, y: (lastPointer.current?.y ?? point.y) + rect.top }
    const to = { x: event.clientX, y: event.clientY }
    lastPointer.current = point
    const element = (event.target instanceof Element ? event.target.closest<HTMLElement>('.slice-fruit') : null)
      ?? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.slice-fruit')
    const id = element?.dataset.id
    const fruit = liveObjects.current.find((item) => item.id === Number(id))
      ?? liveObjects.current.find((item) => {
        const target = document.querySelector<HTMLElement>(`[data-id="${item.id}"]`)
        return target && intersectsFruit(from, to, target.getBoundingClientRect())
      })
    if (fruit) slice(fruit, event.clientX - rect.left, event.clientY - rect.top)
  }

  const start = () => {
    unlockGameSound()
    setSaveStatus(''); setSaveError(false)
    setRewardStatus(''); setRewardBusy(false); setRewardedScore(0); setRewardPending(false); setCelebration(false)
    round.current += 1; running.current = true; startedAt.current = performance.now(); nextSpawn.current = startedAt.current + fruitSpawnInterval(0)
    void client.current.start()?.catch(() => undefined)
    scoreRef.current = 0; comboRef.current = 0; nextId.current = 0
    pointerActive.current = false; lastPointer.current = null
    setLiveObjects([createFruit(nextId.current++, startedAt.current, 0, true, 'apple')]); setScore(0); setCombo(0); setSliced(null); setFinished(false); setStarted(true)
  }

  return <main className="fruit-app" onPointerMove={pointerSlice} onPointerDown={pointerSlice}>
    <header><button onClick={() => { window.location.href = hubUrl }}><ArrowLeft /></button><div><small>BARMОQ BILAN KESISH</small><strong>MEVA KES</strong></div><button><Volume2 /></button></header>
    <section className="fruit-score"><div><small>BALL</small><strong>{rewardedScore || score}</strong></div><div><small>KOMBO</small><strong>x{combo}</strong></div><div><small>JAMI BALL</small><strong aria-label="Jami ball">{balance?.toLocaleString() ?? '—'}</strong></div></section>
    <section className="fruit-arena">
      <div className="fruit-grid" />
      {celebration && <div className="reward-celebration" role="dialog" aria-modal="true" onPointerDown={(event) => event.stopPropagation()}><div><span>🏆</span><small>TABRIKLAYMIZ!</small><h2>10x BONUS!</h2><strong>{(rewardedScore || score * 10).toLocaleString()} ball</strong><p role="status">{rewardPending ? 'Reklama ko‘rildi. Ball tasdiqlanmoqda…' : 'Reklama uchun bonus hisobingizga qo‘shildi!'}</p><button onClick={() => setCelebration(false)}>Davom etish</button></div></div>}
      {saveError && saveStatus && <div className="game-feedback"><p className="game-save-status error" role="alert">{saveStatus}</p><button className="game-retry" onPointerDown={(event) => event.stopPropagation()} onClick={() => finish(score)}>Ballni qayta saqlash</button></div>}
      {!started && !finished && <div className="fruit-panel"><div className="fruit-logo">🍉</div><h1>Meva Kes</h1><p>Mevaga tegib yoki barmoqni surib kes. Har meva 1 ball. Bomba tegsa yoki meva o‘tkazib yuborilsa, o‘yin tugaydi.</p><button onPointerDown={(event) => { if (event.pointerType === 'mouse' && event.button !== 0) return; event.preventDefault(); event.stopPropagation(); start() }} onClick={(event) => { event.stopPropagation(); if (event.detail === 0) start() }}><Play fill="currentColor" /> O‘YNASH</button></div>}
      {finished && <div className="fruit-panel"><small>{endReason === 'bomb' ? 'BOMBA TEKKIZDI' : 'MEVA O‘TKAZIB YUBORILDI'}</small><h1>{rewardedScore || score} ball</h1><p>{endReason === 'bomb' ? 'Bombadan qoch va mevalarni kes!' : 'Mevalarni o‘tkazib yuborma, yana urinib ko‘r.'}</p>{score > 0 && !rewardedScore && <button className="reward-ad-button" disabled={rewardBusy} onPointerDown={(event) => event.stopPropagation()} onClick={() => void watchAd()}>{rewardBusy ? rewardStatus || 'Reklama ochilmoqda…' : `▶ Reklamani ko‘rish — 10x: ${score * 10} ball`}</button>}{rewardStatus && <span className="reward-message" role="status">{rewardStatus}</span>}<button onPointerDown={(event) => { if (event.pointerType === 'mouse' && event.button !== 0) return; event.preventDefault(); event.stopPropagation(); start() }} onClick={(event) => { event.stopPropagation(); if (event.detail === 0) start() }}><RotateCcw /> QAYTA O‘YNASH</button></div>}
      {started && objects.map((fruit) => <button key={fruit.id} data-id={fruit.id} className={`slice-fruit ${fruit.kind}`} onClick={(event) => { event.stopPropagation(); const arena = event.currentTarget.closest<HTMLElement>('.fruit-arena')?.getBoundingClientRect(); if (arena) slice(fruit, event.clientX - arena.left, event.clientY - arena.top) }} style={{ '--x': `${fruit.x}%`, '--drift': `${fruit.drift}%`, '--spin': `${fruit.spin}deg`, animationDuration: `${fruit.duration}ms` } as React.CSSProperties}><span>{fruit.emoji}</span><i /><i /></button>)}
      {started && <div className="knife-cursor" aria-hidden="true" style={{ left: cursor.x, top: cursor.y }}>🔪</div>}
      {started && sliced && <div className="split-fruit" style={{ left: sliced.x, top: sliced.y }}><span>{sliced.emoji}</span><span>{sliced.emoji}</span></div>}
      {started && <div className="slice-tip">BARMОQNI SURIB KES • BOMBAGA TEGMA</div>}
    </section>
  </main>
}
