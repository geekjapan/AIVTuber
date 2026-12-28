import { audioBus } from './devices.js'

function browserVoice(text,signal,started,level) {
  const voice = window.speechSynthesis?.getVoices().find(v => v.localService && v.lang.startsWith('ja'))
  if (!voice) throw new Error('日本語のローカル音声がありません。')
  const line = new SpeechSynthesisUtterance(text)
  line.voice = voice
  return new Promise((resolve,reject) => {
    let timer
    const abort = () => { speechSynthesis.cancel(); finish() }
    function finish(error) {
      clearInterval(timer)
      signal.removeEventListener('abort',abort)
      error ? reject(error) : resolve()
    }
    signal.addEventListener('abort',abort,{once:true})
    line.onstart = () => {
      if (signal.aborted) return
      started()
      timer = setInterval(() => level(.35+.3*Math.sin(performance.now()/60)),60)
    }
    line.onend = () => finish()
    line.onerror = () => finish(new Error('ブラウザが読み上げを開始できません。'))
    speechSynthesis.speak(line)
  })
}

export function output(send, captions, notify, speaker) {
  let current
  const audio = audioBus(level => {
    if (current) current.report('level',level)
    else if (audio.micActive()) send('level',level)
  })
  function stop(id) {
    if (!current || (id && current.id !== id)) return
    current.abort.abort()
    audio.stop()
    current = null
  }
  async function play({id,text,file,expires,voice},clip) {
    stop()
    const abort = new AbortController()
    const {signal} = abort
    const report = (event,data) => {
      if (!signal.aborted) send('playback',{id,event,data})
    }
    current = {id,abort,report}
    let captionTimer
    try {
      const lines = text.replace(/\s+/gu,' ').match(/.{1,30}/gu)
      const show = line => { if (captions()) report('caption',line) }
      if (file || voice !== 'browser') {
        await audio.enable()
        signal.throwIfAborted()
        let bytes
        if (file) bytes = await clip.arrayBuffer()
        else {
          const result = await fetch('/api/voice',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({text,voice}),signal})
          if (!result.ok) throw new Error(result.status === 503 ? await result.text() : '日本語音声を合成できません。')
          bytes = await result.arrayBuffer()
          signal.throwIfAborted()
          if (speaker) await audio.prepareObs()
        }
        signal.throwIfAborted()
        await audio.play(bytes,signal,duration => {
          report('start')
          if (file) return
          show(lines[0])
          if (lines.length < 2) return
          let index = 1
          captionTimer = setInterval(() => {
            show(lines[index++])
            if (index === lines.length) clearInterval(captionTimer)
          },duration*1000/lines.length)
        },expires)
      } else {
        if (Date.now() >= expires) throw new Error('コメントの待ち時間を超えました。')
        for (const line of lines) {
          signal.throwIfAborted()
          await browserVoice(line,signal,() => { report('start'); show(line) },amount => report('level',amount))
        }
      }
      report('finish')
    } catch (error) {
      if (!signal.aborted) {
        report('error')
        notify(error.message)
      }
    } finally {
      clearInterval(captionTimer)
      if (current?.id === id) current = null
    }
  }
  return {audio,play,stop}
}
