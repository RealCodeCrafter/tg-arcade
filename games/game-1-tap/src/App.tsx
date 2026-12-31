import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Volume2 } from 'lucide-react'
import './App.css'
import { BALANCE_EVENT, gameClient, gameErrorMessage, gameResultMessage, hubUrl, playGameTone, prepareRewardedAd, refreshWeeklyBalance, rewardErrorMessage, unlockGameSound } from '../../game-client'

const THROW_INTERVAL_MS = 180
const THROW_ANIMATION_MS = 150

export default function App() {
  const [started, setStarted] = useState(false)
  const [finished, setFinished] = useState(false)
  const [score, setScore] = useState(0)
  const [knives, setKnives] = useState<number[]>([])
  const [throwing, setThrowing] = useState(false)
  const [throwIndex, setThrowIndex] = useState(0)
  const [message, setMessage] = useState('PICHОQ OT!')
  const [balance, setBalance] = useState<number | null>(null)
  const rotationRef = useRef(0)
  const wheelRef = useRef<HTMLDivElement>(null)
  const scoreRef = useRef(0)
  const throwingRef = useRef(false)
  const nextThrowAt = useRef(0)
  const knivesRef = useRef<number[]>([])
  const queued = useRef(0)
  const queueTimer = useRef<number | null>(null)
  const running = useRef(false)
  const round = useRef(0)
  const client = useRef(gameClient('tap'))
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
  const finish = (value: number) => {
    const token = round.current
    setSaveStatus('Ball saqlanmoqda…'); setSaveError(false)
    void client.current.finish(value).then((result) => {
      if (token !== round.current) return
      setSaveStatus(gameResultMessage(result, value))
    }).catch((error: Error) => { if (token !== round.current) return; setSaveStatus(gameErrorMessage(error)); setSaveError(true) })
  }

  useEffect(() => {
    if (!started) return
    let frame = 0
    let previous = performance.now()
    const animate = (now: number) => {
      const delta = Math.min(50, now - previous)
      previous = now
      const acceleration = 0.5 + Math.min(scoreRef.current * .14, 2.6)
      rotationRef.current = (rotationRef.current + acceleration * delta / 16) % 360
      if (wheelRef.current) wheelRef.current.style.transform = `rotate(${rotationRef.current}deg)`
      frame = window.requestAnimationFrame(animate)
    }
    frame = window.requestAnimationFrame(animate)
    return () => window.cancelAnimationFrame(frame)
  }, [started])

  function scheduleQueued(token: number) {
    if (queueTimer.current !== null || !queued.current || !running.current) return
    const delay = Math.max(0, nextThrowAt.current - performance.now())
    queueTimer.current = window.setTimeout(() => {
      queueTimer.current = null
      if (token === round.current && queued.current && running.current && !throwingRef.current) {
        queued.current -= 1
        launchKnife()
      }
    }, delay)
  }

  function launchKnife() {
    if (!running.current || throwingRef.current) return
    const token = round.current
    throwingRef.current = true
    nextThrowAt.current = performance.now() + THROW_INTERVAL_MS
    playGameTone('stick')
    setThrowing(true)
    setThrowIndex((value) => value + 1)
    setMessage('PICHОQ OT!')
    const hit = knivesRef.current.some((angle) => {
        const physicalAngle = ((angle + rotationRef.current) % 360 + 360) % 360
        const diff = Math.abs(((physicalAngle - 180 + 540) % 360) - 180)
        return diff < 10
    })
    if (hit) {
        running.current = false; queued.current = 0
        setStarted(false); setFinished(true); setMessage('PICHОQ TEKKIZDI!')
        playGameTone('hit')
        finish(scoreRef.current)
    } else {
        void client.current.action('knife', rotationRef.current)?.catch(() => undefined)
        const next = [...knivesRef.current, 180 - rotationRef.current]
        knivesRef.current = next
        scoreRef.current = next.length
        setKnives(next); setScore(scoreRef.current)
        setMessage(next.length % 5 === 0 ? 'ZO‘R!' : 'PICHОQ OT!')
    }
    window.setTimeout(() => {
      if (token !== round.current) return
      throwingRef.current = false
      setThrowing(false)
      scheduleQueued(token)
    }, THROW_ANIMATION_MS)
  }

  const throwKnife = () => {
    if (!running.current) return
    const now = performance.now()
    if (throwingRef.current || now < nextThrowAt.current) {
      queued.current = Math.min(3, queued.current + 1)
      setMessage(`NAVBATDA: ${queued.current}`)
      if (!throwingRef.current) scheduleQueued(round.current)
      return
    }
    launchKnife()
  }

  const start = () => {
    unlockGameSound()
    setSaveStatus(''); setSaveError(false)
    setRewardStatus(''); setRewardBusy(false); setRewardedScore(0); setRewardPending(false); setCelebration(false)
    round.current += 1; running.current = true
    void client.current.start()?.catch(() => undefined)
    if (queueTimer.current !== null) window.clearTimeout(queueTimer.current)
    queueTimer.current = null; queued.current = 0
    knivesRef.current = []
    setKnives([]); setScore(0); scoreRef.current = 0; rotationRef.current = 0
    if (wheelRef.current) wheelRef.current.style.transform = 'rotate(0deg)'
    throwingRef.current = false; setThrowing(false)
    nextThrowAt.current = 0
    setFinished(false); setStarted(true); setMessage('PICHОQ OT!')
  }

  return (
    <main className="knife-app">
      <header><button onClick={() => { window.location.href = hubUrl }}><ArrowLeft /></button><div><small>BO‘SH JOYGA OTISH</small><strong>PICHОQ AYLANА</strong></div><button><Volume2 /></button></header>
      <section className="knife-score"><div><small>BALL</small><strong>{rewardedScore || score}</strong></div><div><small>JAMI BALL</small><strong aria-label="Jami ball">{balance?.toLocaleString() ?? '—'}</strong></div><div><small>PICHОQ</small><strong>{knives.length + 1}</strong></div></section>
      <section className="knife-arena" onPointerDown={throwKnife}>
        <div className="knife-grid" />
        {celebration && <div className="reward-celebration" role="dialog" aria-modal="true" onPointerDown={(event) => event.stopPropagation()}><div><span>🏆</span><small>TABRIKLAYMIZ!</small><h2>10x BONUS!</h2><strong>{(rewardedScore || score * 10).toLocaleString()} ball</strong><p role="status">{rewardPending ? 'Reklama ko‘rildi. Ball tasdiqlanmoqda…' : 'Reklama uchun bonus hisobingizga qo‘shildi!'}</p><button onClick={() => setCelebration(false)}>Davom etish</button></div></div>}
        {saveError && saveStatus && <div className="game-feedback"><p className="game-save-status error" role="alert">{saveStatus}</p><button className="game-retry" onPointerDown={(event) => event.stopPropagation()} onClick={() => finish(score)}>Ballni qayta saqlash</button></div>}
        {!started && !finished && <div className="knife-panel"><div className="knife-logo">🔪</div><h1>Pichoq Aylana</h1><p>Har qadalgan pichoq 1 ball. Pichoqlar bir-biriga tegmasin. Ball limiti yo‘q.</p><button onPointerDown={(event) => { if (event.pointerType === 'mouse' && event.button !== 0) return; event.preventDefault(); event.stopPropagation(); unlockGameSound(); start() }} onClick={(event) => { event.stopPropagation(); if (event.detail === 0) start() }}><Play fill="currentColor" /> O‘YNASH</button></div>}
        {finished && <div className="knife-panel"><small>{message}</small><h1>{rewardedScore || score} ball</h1><p>Yana bir marta urinib ko‘r.</p>{score > 0 && !rewardedScore && <button className="reward-ad-button" disabled={rewardBusy} onPointerDown={(event) => event.stopPropagation()} onClick={() => void watchAd()}>{rewardBusy ? rewardStatus || 'Reklama ochilmoqda…' : `▶ Reklamani ko‘rish — 10x: ${score * 10} ball`}</button>}{rewardStatus && <span className="reward-message" role="status">{rewardStatus}</span>}<button onPointerDown={(event) => { if (event.pointerType === 'mouse' && event.button !== 0) return; event.preventDefault(); event.stopPropagation(); unlockGameSound(); start() }} onClick={(event) => { event.stopPropagation(); if (event.detail === 0) start() }}><RotateCcw /> QAYTA O‘YNASH</button></div>}
        {started && <div className="knife-board">
          <div ref={wheelRef} className="knife-wheel">
            <div className="wheel-rings" />
            {knives.map((angle, index) => <i key={index} style={{ transform: `rotate(${angle}deg) translateY(-92px)` }}><div className="knife-piece stuck-piece"><span className="knife-blade" /><span className="knife-handle" /></div></i>)}
            <span>◎</span>
          </div>
          <div key={throwIndex} className={`knife-throw ${throwing ? 'throwing' : ''}`}><div className="knife-piece throw-piece"><span className="knife-blade" /><span className="knife-handle" /></div></div>
          <div className="knife-status">{message}</div>
        </div>}
      </section>
    </main>
  )
}
