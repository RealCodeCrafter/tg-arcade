import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Volume2 } from 'lucide-react'
import './App.css'
import { gameClient, gameErrorMessage, gameResultMessage, hubUrl } from '../../game-client'

const THROW_INTERVAL_MS = 340

export default function App() {
  const [started, setStarted] = useState(false)
  const [finished, setFinished] = useState(false)
  const [score, setScore] = useState(0)
  const [rotation, setRotation] = useState(0)
  const [knives, setKnives] = useState<number[]>([])
  const [throwing, setThrowing] = useState(false)
  const [throwIndex, setThrowIndex] = useState(0)
  const [message, setMessage] = useState('PICHОQ OT!')
  const [best, setBest] = useState(() => Number(localStorage.getItem('knife-best') ?? 0))
  const rotationRef = useRef(0)
  const scoreRef = useRef(0)
  const throwingRef = useRef(false)
  const nextThrowAt = useRef(0)
  const knivesRef = useRef<number[]>([])
  const queued = useRef(0)
  const queueTimer = useRef<number | null>(null)
  const running = useRef(false)
  const round = useRef(0)
  const client = useRef(gameClient('tap'))
  const [loading, setLoading] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [saveError, setSaveError] = useState(false)
  const finish = (value: number) => {
    setSaveStatus('Ball saqlanmoqda…'); setSaveError(false)
    void client.current.finish(value).then((result) => {
      setSaveStatus(gameResultMessage(result, value))
    }).catch((error: Error) => { setSaveStatus(gameErrorMessage(error)); setSaveError(true) })
  }

  useEffect(() => {
    if (!started) return
    const timer = window.setInterval(() => {
      const acceleration = 0.5 + Math.min(scoreRef.current * .14, 2.6)
      rotationRef.current = (rotationRef.current + acceleration) % 360
      setRotation(rotationRef.current)
    }, 16)
    return () => window.clearInterval(timer)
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
    client.current.action()
    setThrowing(true)
    setThrowIndex((value) => value + 1)
    setMessage('PICHОQ OT!')
    window.setTimeout(() => {
      if (token !== round.current) return
      const hit = knivesRef.current.some((angle) => {
        const physicalAngle = ((angle + rotationRef.current) % 360 + 360) % 360
        const diff = Math.abs(((physicalAngle - 180 + 540) % 360) - 180)
        return diff < 10
      })
      if (hit) {
        running.current = false; queued.current = 0
        setStarted(false); setFinished(true); setMessage('PICHОQ TEKKIZDI!')
        playSound('hit')
        setBest((value) => Math.max(value, scoreRef.current))
        finish(scoreRef.current)
      } else {
        const next = [...knivesRef.current, 180 - rotationRef.current]
        knivesRef.current = next
        scoreRef.current = next.length
        setKnives(next); setScore(scoreRef.current)
        playSound('stick')
        setMessage(next.length % 5 === 0 ? 'ZO‘R!' : 'PICHОQ OT!')
      }
      throwingRef.current = false
      setThrowing(false)
      scheduleQueued(token)
    }, 220)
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

  const playSound = (type: 'stick' | 'hit') => {
    const audio = new AudioContext()
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    oscillator.type = type === 'hit' ? 'sawtooth' : 'square'
    oscillator.frequency.setValueAtTime(type === 'hit' ? 90 : 420, audio.currentTime)
    oscillator.frequency.exponentialRampToValueAtTime(type === 'hit' ? 45 : 180, audio.currentTime + .16)
    gain.gain.setValueAtTime(.18, audio.currentTime)
    gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .18)
    oscillator.connect(gain).connect(audio.destination)
    oscillator.start(); oscillator.stop(audio.currentTime + .18)
  }

  const start = async () => {
    if (loading) return
    setLoading(true); setSaveStatus(''); setSaveError(false)
    try { await client.current.start() } catch (error) {
      setSaveStatus((error as Error).message); setSaveError(true); setLoading(false); return
    }
    setLoading(false)
    round.current += 1; running.current = true
    if (queueTimer.current !== null) window.clearTimeout(queueTimer.current)
    queueTimer.current = null; queued.current = 0
    knivesRef.current = []
    setKnives([]); setScore(0); scoreRef.current = 0; setRotation(0); rotationRef.current = 0
    throwingRef.current = false; setThrowing(false)
    nextThrowAt.current = 0
    setFinished(false); setStarted(true); setMessage('PICHОQ OT!')
  }

  return (
    <main className="knife-app">
      <header><button onClick={() => { window.location.href = hubUrl }}><ArrowLeft /></button><div><small>BO‘SH JOYGA OTISH</small><strong>PICHОQ AYLANА</strong></div><button><Volume2 /></button></header>
      <section className="knife-score"><div><small>BALL</small><strong>{score}</strong></div><div><small>BEST</small><strong>{best}</strong></div><div><small>PICHОQ</small><strong>{knives.length + 1}</strong></div></section>
      <section className="knife-arena" onPointerDown={throwKnife}>
        <div className="knife-grid" />
        {saveError && saveStatus && <div className="game-feedback"><p className="game-save-status error" role="alert">{saveStatus}</p><button className="game-retry" onPointerDown={(event) => event.stopPropagation()} onClick={() => finish(score)}>Ballni qayta saqlash</button></div>}
        {!started && !finished && <div className="knife-panel"><div className="knife-logo">🔪</div><h1>Pichoq Aylana</h1><p>Har qadalgan pichoq 1 ball. Pichoqlar bir-biriga tegmasin. Ball limiti yo‘q.</p><button disabled={loading} onClick={(event) => { event.stopPropagation(); void start() }}><Play fill="currentColor" /> {loading ? 'YUKLANMOQDA…' : 'O‘YNASH'}</button></div>}
        {finished && <div className="knife-panel"><small>{message}</small><h1>{score} ball</h1><p>Yana bir marta urinib ko‘r.</p><button disabled={loading} onClick={(event) => { event.stopPropagation(); void start() }}><RotateCcw /> QAYTA O‘YNASH</button></div>}
        {started && <div className="knife-board">
          <div className="knife-wheel" style={{ transform: `rotate(${rotation}deg)` }}>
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
