import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Volume2 } from 'lucide-react'
import './App.css'
import { PIPE_TICK_MS, gameClient, gameErrorMessage, gameResultMessage, hubUrl, pipeSpacing } from '../../game-client'

function BirdIllustration() {
  return <div className="bird-svg" aria-hidden="true"><span className="bird-body" /><span className="bird-head" /><span className="bird-beak" /><span className="bird-eye" /><span className="bird-wing" /><span className="bird-tail" /></div>
}

export default function App() {
  const [started,setStarted]=useState(false)
  const [finished,setFinished]=useState(false)
  const [birdY,setBirdY]=useState(45)
  const [pipes,setPipes]=useState<{x:number;gap:number;passed?:boolean}[]>([{x:75,gap:42},{x:111,gap:48},{x:147,gap:38}])
  const pipesRef=useRef(pipes)
  const [score,setScore]=useState(0)
  const [best,setBest]=useState(()=>Number(localStorage.getItem('bird-best')??0))
  const velocityRef=useRef(0)
  const scoreRef=useRef(0)
  const ended=useRef(false)
  const client=useRef(gameClient('dodge'))
  const [loading,setLoading]=useState(false)
  const [saveStatus,setSaveStatus]=useState('')
  const [saveError,setSaveError]=useState(false)
  const finish=(value:number)=>{setSaveStatus('Ball saqlanmoqda…');setSaveError(false);void client.current.finish(value).then(result=>{setSaveStatus(gameResultMessage(result,value))}).catch((error:Error)=>{setSaveStatus(gameErrorMessage(error));setSaveError(true)})}

  useEffect(()=>{
    if(!started)return
    const timer=window.setInterval(()=>{
      velocityRef.current+=0.35
      setBirdY(v=>v+velocityRef.current)
      const speed = 1 + Math.min(scoreRef.current / 35, 1.8)
      const next=pipesRef.current.map(p=>({...p,x:p.x-speed}))
      if(next[0].x<-12) next.push({x:next[next.length-1].x+pipeSpacing(speed),gap:30+Math.random()*35})
      const filtered=next.filter(p=>p.x>-12)
      const passed=filtered.find(p=>p.x<15&&!p.passed)
      if(passed&&!ended.current){passed.passed=true;scoreRef.current+=1;client.current.action();setScore(scoreRef.current)}
      pipesRef.current=filtered;setPipes(filtered)
    },PIPE_TICK_MS)
    return()=>window.clearInterval(timer)
  },[started])

  useEffect(()=>{
    if(!started)return
    if(!ended.current&&(birdY<3||birdY>97||pipes.some(p=>p.x<28&&p.x>15&&(birdY<p.gap-10||birdY>p.gap+10)))){
      ended.current=true;setStarted(false);setFinished(true);setBest(v=>Math.max(v,score));finish(score)
    }
  },[birdY,pipes,started,score])

  const flap=()=>{if(!started)return;client.current.action();velocityRef.current=-3.2;playSound()}
  const playSound=()=>{const audio=new AudioContext();const oscillator=audio.createOscillator();const gain=audio.createGain();oscillator.type='sine';oscillator.frequency.setValueAtTime(520,audio.currentTime);oscillator.frequency.exponentialRampToValueAtTime(760,audio.currentTime+.08);gain.gain.setValueAtTime(.12,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.09);oscillator.connect(gain).connect(audio.destination);oscillator.start();oscillator.stop(audio.currentTime+.1)}
  const start=async()=>{if(loading)return;setLoading(true);setSaveStatus('');setSaveError(false);try{await client.current.start()}catch(error){setSaveStatus((error as Error).message);setSaveError(true);setLoading(false);return}setLoading(false);ended.current=false;setBirdY(45);velocityRef.current=0;pipesRef.current=[{x:75,gap:42},{x:111,gap:48},{x:147,gap:38}];setPipes(pipesRef.current);setScore(0);scoreRef.current=0;setFinished(false);setStarted(true)}

  return <main className="bird-app" onPointerDown={flap}>
    <header><button onClick={()=>{window.location.href=hubUrl}}><ArrowLeft/></button><div><small>TESHIKDAN O‘TKAZISH</small><strong>QUSH UCHAR</strong></div><button><Volume2/></button></header>
    <section className="bird-score"><div><small>BALL</small><strong>{score}</strong></div><div><small>BEST</small><strong>{best}</strong></div><div><small>HOLAT</small><strong>{started?'UCHMOQDA':'TAYYOR'}</strong></div></section>
    <section className="bird-arena">
      <div className="bird-sky"><span/><span/><span/></div>
      {saveError&&saveStatus&&<div className="game-feedback"><p className="game-save-status error" role="alert">{saveStatus}</p><button className="game-retry" onPointerDown={e=>e.stopPropagation()} onClick={()=>finish(score)}>Ballni qayta saqlash</button></div>}
      {!started&&!finished&&<div className="bird-panel"><div className="bird-logo"><BirdIllustration /></div><h1>Qush Uchar</h1><p>Har teshik 1 ball. Ekranga tegib qushni ko‘tar. Ball limiti yo‘q.</p><button disabled={loading} onClick={e=>{e.stopPropagation();void start()}}><Play fill="currentColor"/> {loading?'YUKLANMOQDA…':'O‘YNASH'}</button></div>}
      {finished&&<div className="bird-panel"><small>DEVORGA TEKKIZDI</small><h1>{score} ball</h1><p>Yana bir marta urinib ko‘r.</p><button disabled={loading} onClick={e=>{e.stopPropagation();void start()}}><RotateCcw/> QAYTA O‘YNASH</button></div>}
      {started&&<>
        {pipes.map((p,i)=><div key={i} className="pipe" style={{left:`${p.x}%`}}><div className="pipe-top" style={{height:`${p.gap-10}%`}}/><div className="pipe-bottom" style={{top:`${p.gap+10}%`}}/></div>)}
        <div className="bird" style={{top:`${birdY}%`}}>
          <BirdIllustration />
        </div>
      </>}
      {started&&<div className="bird-tip">EKRANGA TEGIB KO‘TARING</div>}
    </section>
  </main>
}
