import { createStage } from './avatar.js'
import { formats, expressions, samplePose } from './pose.js'
import { rigLayers } from './rig.js'
import { audioBus, camera, connectVts } from './devices.js'

const $ = id => document.getElementById(id)
const overlay = location.pathname === '/stage'
const url = location.origin + '/stage'
const names = {iki:'2D · Iki',mavatar:'2D · Mesh Avatar',psd:'2D · Still2Rig',vrm:'3D · VRM',glb:'3D · TalkingHead'}
const modes = {apple:'Apple で応答',chat:'ローカルAIで応答',airi:'AIRI で応答',kit:'AITuberKit に送る'}
let socket, scene, capabilities, noticeTimer, stopCamera, stopVts, job, filename
const captionsOnly = overlay && new URLSearchParams(location.search).has('captions')
const stage = captionsOnly ? null : createStage($('stage'),notify)
const audio = audioBus(amount => send('level',amount))

function notify(text) {
  if (overlay) return console.error(text)
  const host = $('tools').open ? $('tools') : document.body
  host.append($('notice'))
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { $('notice').hidden = true },5500)
}

function send(type,value) {
  if (socket.readyState === WebSocket.OPEN && !overlay) socket.send(JSON.stringify({type,value}))
}

function setup(event) {
  capabilities = event
  $('controls').inert = $('settings').disabled = false
  const mode = $('mode')
  const selected = mode.value
  mode.options.length = 1
  for (const [key,label] of Object.entries(modes)) if (event[key === 'chat' ? 'llm' : key]) mode.add(new Option(label,key))
  if ([...mode.options].some(o => o.value === selected)) mode.value = selected
  $('voice-engine').textContent = event.nativeVoice ? '読み上げ · macOS 日本語' : '読み上げ · ブラウザのローカル音声'
  $('help').textContent = event.camera ? 'MediaPipe のモデルを検出しました。' :
    'カメラを使うには、ターミナルで npm run camera を実行してから再起動してください。'
}

function display(snapshot) {
  scene = snapshot
  if (captionsOnly) {
    $('stage').querySelector('p').textContent = scene.caption
    return
  }
  stage.update(scene)
  if (overlay) return
  $('source').value = scene.source
  $('tracking-status').textContent = scene.source === 'idle' ? '自動' : scene.pose ? '検出中' : '入力待ち'
  $('zoom').value = Math.round(scene.zoom * 100)
  $('percent').value = $('zoom').value + '%'
  $('viewers').textContent = `透過出力 ${scene.viewers} 件`
  $('name').textContent = scene.model ? (filename || '読込済みモデル') : 'こはく'
  $('kind').textContent = names[scene.model?.format ?? 'iki']
  document.querySelector('.portrait').textContent = scene.model ? names[scene.model.format].slice(0,2) : ''
  $('reset').hidden = !scene.model
  $('save').disabled = Boolean(scene.model && scene.model.format !== 'iki')
  const strength = Math.round(100 * scene.level)
  const level = document.querySelector('.level')
  level.setAttribute('aria-valuenow',strength)
  level.firstElementChild.style.width = strength + '%'
  for (const button of $('expressions').children)
    button.setAttribute('aria-pressed', button.value === scene.expression)
}

function connect() {
  socket = new WebSocket('ws://' + location.host + (overlay ? '/watch' : '/control'))
  socket.onmessage = ({data}) => {
    const event = JSON.parse(data)
    if (event.type === 'ready') setup(event)
    if (event.type === 'scene') {
      document.documentElement.classList.add('connected')
      $('connection').textContent = 'ローカル接続'
      display(event)
    }
    if (event.type === 'say') speak(event.text,'voice')
    if (event.type === 'error') notify(event.message)
  }
  socket.onclose = event => {
    stage?.disconnect()
    document.documentElement.classList.remove('connected')
    $('connection').textContent = '切断'
    if (!overlay) {
      capabilities = null
      $('controls').inert = $('settings').disabled = true
      $('tools').close()
      stage.discard()
      stopDevices()
    }
    if (event.code === 1008) notify('操作画面は別のタブで開いています。')
    else setTimeout(connect,1500)
  }
}

function stopDevices() {
  cancelSpeech()
  stopCamera?.()
  stopCamera = null
  stopVts?.()
  micOff()
  $('source').value = 'idle'
}

async function importAvatar(format,bytes,name) {
  if (!formats.includes(format)) throw new Error('対応形式は .iki、.mavatar、.psd、.vrm、.glb です。')
  if (!bytes.byteLength || bytes.byteLength > 64*1024*1024) throw new Error('モデルは64 MBまでです。')
  const owner = capabilities
  if (!owner) throw new Error('操作画面に接続してください。')
  await stage.prepare(format,bytes)
  try {
    if (owner !== capabilities) throw new Error()
    const response = await fetch('/api/avatar/'+format,{
      method:'POST',headers:{'X-Studio':owner.session},body:bytes
    })
    if (!response.ok || !(await response.text())) throw new Error()
    filename = name
    $('name').textContent = name
  } catch {
    stage.discard()
    throw new Error('転送できませんでした。再接続してからお試しください。')
  }
}

async function load(input) {
  if (!input.files.length || $('import').disabled) return
  const files = Array.from(input.files)
  input.value = ''
  const file = files[0]
  $('reset').disabled = $('import').disabled = $('rig').disabled = true
  try {
    if (files.reduce((s,item) => s+item.size,0) > 64*1024*1024) throw new Error('合計64 MBまでです。')
    if (input === $('layers')) {
      if (!files.every(f => f.type === 'image/png')) throw new Error('透過PNGを選択してください。')
      await importAvatar('iki',await rigLayers(files),'マイアバター')
    } else {
      const format = file.name.split('.').pop().toLowerCase()
      await importAvatar(format,await file.arrayBuffer(),file.name)
    }
    $('tools').close()
  } catch (error) {
    notify('読込失敗 · ' + error.message)
  } finally {
    $('reset').disabled = $('import').disabled = $('rig').disabled = false
  }
}

async function post(path,text,signal) {
  const response = await fetch('/api/'+path,{method:'POST',body:JSON.stringify({text}),
    headers:{'Content-Type':'application/json'},signal})
  if (!response.ok) throw new Error(await response.text())
  return response
}

function browserVoice(text,signal) {
  const voice = window.speechSynthesis?.getVoices().find(v => v.localService && v.lang.startsWith('ja'))
  if (!voice) throw new Error('端末の日本語音声がありません。音声ファイルを再生できます。')
  const line = new SpeechSynthesisUtterance(text)
  line.voice = voice
  return new Promise((resolve,reject) => {
    let timer
    const finish = () => { clearInterval(timer); send('level',0); resolve() }
    signal.addEventListener('abort',() => { speechSynthesis.cancel(); finish() },{once:true})
    line.onstart = () => { timer = setInterval(() => send('level',.35+.3*Math.sin(performance.now()/60)),60) }
    line.onend = finish
    line.onerror = () => { clearInterval(timer); reject(new Error('ブラウザが読み上げを開始できません。')) }
    speechSynthesis.speak(line)
  })
}

function cancelSpeech() {
  job?.abort()
  audio.stop()
}

function buttonText() {
  const mode = $('mode').value
  $('play').classList.toggle('busy',Boolean(job))
  $('play').querySelector('span').textContent = job ? '停止' : mode === 'voice' ? '話す' : mode === 'kit' ? '送信' : '応答'
}

async function speak(text,mode,file) {
  if (!capabilities) return notify('操作画面に接続してください。')
  if (job) return notify('発話中です。停止するか、読み上げの終了を待ってください。')
  if (!file && !text.trim()) return notify('テキストを入力してください。')
  job = new AbortController()
  const {signal} = job
  let captionTimer
  buttonText()
  try {
    if (mode === 'kit') {
      await post('kit',text,signal)
      return notify('AITuberKit が発話リクエストを受け付けました。')
    }
    await audio.enable()
    if (mode !== 'voice') text = await (await post(mode,text,signal)).text()
    signal.throwIfAborted()
    if (file) return await audio.play(await file.arrayBuffer(),signal)
    const lines = text.replace(/\s+/gu,' ').match(/.{1,30}/gu)
    const show = line => { if ($('captions').checked) send('caption',line) }
    if (capabilities.nativeVoice) {
      const wave = await (await post('voice',text,signal)).arrayBuffer()
      await audio.play(wave,signal,duration => {
        show(lines[0])
        if (lines.length < 2) return
        let index = 1
        captionTimer = setInterval(() => {
          show(lines[index++])
          if (index === lines.length) clearInterval(captionTimer)
        },duration*1000/lines.length)
      })
    } else {
      for (const line of lines) {
        signal.throwIfAborted()
        show(line)
        await browserVoice(line,signal)
      }
    }
  } catch (error) {
    if (!signal.aborted) notify(error.message)
  } finally {
    clearInterval(captionTimer)
    send('caption','')
    send('level',0)
    job = null
    buttonText()
  }
}

function on(id) { return $(id).getAttribute('aria-checked') === 'true' }
function toggle(id,active) { $(id).setAttribute('aria-checked',active) }
function micOff() {
  audio.endMic()
  toggle('mic',false)
  $('vc').disabled = false
}

function studioControls() {
  const faces = [
    ['通常','M8 10v1m8-1v1M9 15q3 2 6 0'],
    ['笑顔','M6 11q2-4 4 0m4 0q2-4 4 0M8 14q4 7 8 0Z'],
    ['ウインク','M8 9v2m6 0 3-1-3-1M9 15q3 3 6 0'],
    ['驚き','M8 9v1m8-1v1M10 15a2 2 0 1 0 4 0a2 2 0 0 0-4 0'],
    ['悲しい','M6 10l3-2m6 0 3 2M9 16q3-3 6 0']
  ]
  expressions.forEach((expression,i) => {
    const button = document.createElement('button')
    button.value = expression
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="${faces[i][1]}"/></svg>${faces[i][0]}`
    button.onclick = () => send('expression',expression)
    $('expressions').append(button)
  })
  for (const button of document.querySelectorAll('.backgrounds button')) {
    button.onclick = () => {
      $('preview').dataset.bg = button.dataset.bg
      for (const choice of button.parentElement.children) choice.setAttribute('aria-pressed',choice === button)
    }
  }
  $('expand').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('preview').requestFullscreen()
  $('zoom').oninput = () => send('zoom',Number($('zoom').value)/100)
  $('import').onclick = () => $('model').click()
  $('rig').onclick = () => $('layers').click()
  $('layers').onchange = () => load($('layers'))
  $('model').onchange = () => load($('model'))
  $('reset').onclick = () => send('resetModel')
  $('save').onclick = () => {
    const current = stage.current()
    if (current?.format !== 'iki') return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([current.bytes],{type:'application/json'}))
    link.download = scene.model ? 'avatar.iki' : 'kohaku.iki'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),1000)
  }
  $('settings').onclick = () => $('tools').showModal()
  $('close').onclick = () => $('tools').close()
  $('overlay-url').value = url
  $('vc-command').value = 'vcclient-server --listen 127.0.0.1 --port 18888 --allow-origin ' + location.origin
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(url); notify('透過出力のURLをコピーしました。') }
    catch { $('tools').showModal(); $('overlay-url').select() }
  }
  $('source').onchange = async () => {
    const source = $('source').value
    stopCamera?.()
    stopCamera = null
    $('source').disabled = true
    try {
      if (source === 'camera') {
        if (!capabilities.camera) throw new Error('npm run camera を実行して再起動してください。')
        const owner = capabilities
        const stop = await camera(value => send('pose',value),() => {
          stopCamera?.()
          stopCamera = null
          send('source','idle')
          notify('カメラの入力が停止しました。')
        })
        if (owner !== capabilities) return stop()
        stopCamera = stop
      }
      send('source',source)
    } catch (error) {
      send('source','idle')
      notify(error.message)
    } finally { $('source').disabled = false }
  }
  $('vc').onclick = () => toggle('vc',!on('vc'))
  $('mic').onclick = async () => {
    if (on('mic')) return micOff()
    $('mic').disabled = $('vc').disabled = true
    try {
      const owner = capabilities
      await audio.beginMic(on('vc'),() => {micOff(); notify('マイクまたはVCClientが切断されました。')})
      if (owner !== capabilities) return micOff()
      toggle('mic',true)
    } catch (error) {
      micOff()
      notify(error.message)
    } finally { $('mic').disabled = false }
  }
  $('vts').onclick = () => {
    if (on('vts')) return stopVts()
    $('vts').disabled = true
    stopVts = connectVts(() => samplePose(scene,Date.now()/1000),active => {
      if (!active && !on('vts')) notify('VTube Studio の起動と Plugin API の許可を確認してください。')
      toggle('vts',active)
      $('vts').disabled = false
    })
  }
  $('mode').onchange = buttonText
  $('speak').onsubmit = event => {
    event.preventDefault()
    if (job) return cancelSpeech()
    speak($('text').value.trim(),$('mode').value)
  }
  $('text').onkeydown = event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) $('speak').requestSubmit()
  }
  $('captions').onchange = () => { if (!$('captions').checked) send('caption','') }
  $('audio').onclick = () => $('clip').click()
  $('clip').onchange = () => {
    const file = $('clip').files[0]
    $('clip').value = ''
    if (!file) return
    if (file.size > 32*1024*1024) return notify('音声ファイルは32 MBまでです。')
    speak('','voice',file)
  }
  window.addEventListener('pagehide', () => {stopDevices(); audio.close()})
}

if (overlay) {
  document.title = 'AIVTuber · 透過出力'
} else studioControls()
connect()
