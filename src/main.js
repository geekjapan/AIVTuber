import { createStage } from './avatar.js'
import { formats, expressions, samplePose } from './pose.js'
import { rigLayers } from './rig.js'
import { camera, connectVts } from './devices.js'
import { output } from './output.js'
import { livePanel } from './live.js'

const $ = id => document.getElementById(id)
const speaker = location.pathname === '/audio'
const overlay = location.pathname === '/stage' || speaker
const url = location.origin + '/stage'
const names = {iki:'2D · Iki',mavatar:'2D · Mesh Avatar',psd:'2D · Still2Rig',
  inx:'2D · nijilive INX',inp:'2D · nijilive INP',vrm:'3D · VRM',glb:'3D · TalkingHead'}
const modes = {apple:'Apple で応答',chat:'ローカルAIで応答',airi:'AIRI で応答',kit:'AITuberKit に送る'}
const voices = {kyoko:'Kyoko',browser:'ブラウザ',mio:'mio',yamato:'yamato'}
let socket, scene, capabilities, noticeTimer, stopCamera, stopVts, busy, currentId, filename, clip
const captionsOnly = overlay && new URLSearchParams(location.search).has('captions')
const stage = captionsOnly || speaker ? null : createStage($('stage'),notify)
const player = output(send,() => $('captions').checked,notify,speaker)
const audio = player.audio
const live = overlay ? null : livePanel({send,notify,enable:soundOn,silence})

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
  if (socket.readyState === WebSocket.OPEN && (!overlay || speaker)) socket.send(JSON.stringify({type,value}))
}

function setup(event) {
  capabilities = event
  if (speaker) {
    audio.enable().then(() => send('audioReady')).catch(() => notify('再生を許可してください。'))
    return
  }
  live.setup(event)
  $('controls').inert = $('settings').disabled = false
  send('captions',$('captions').checked)
  const mode = $('mode')
  const selected = mode.value
  mode.options.length = 1
  for (const [key,label] of Object.entries(modes)) if (event[key === 'chat' ? 'llm' : key]) mode.add(new Option(label,key))
  if ([...mode.options].some(o => o.value === selected)) mode.value = selected
  $('help').textContent = event.camera ? 'MediaPipe のモデルを検出しました。' :
    'カメラを使うには、ターミナルで npm run camera を実行してから再起動してください。'
}

function showOutput(event) {
  live.output(event)
  $('audio').disabled = event.selected
  const select = $('voice')
  if (select.disabled && !event.installing && event.voices.length > 1) notify('mio と yamato を選べます。')
  select.replaceChildren()
  const missing = !event.voices.includes(event.voice)
  if (missing) {
    const previous = new Option(voices[event.voice]+'（要修復）',event.voice)
    previous.disabled = true
    select.add(previous)
  }
  for (const id of event.voices) {
    const option = new Option(voices[id],id)
    option.disabled = event.selected && id === 'browser'
    select.add(option)
  }
  const action = missing || event.voices.length > 1 ? '音声データの確認・修復' : 'mio・yamato を取得（約10 MB）'
  select.add(new Option(event.installing ? '取得中…' : action,'install'))
  select.value = event.installing ? 'install' : event.voice
  select.disabled = event.installing
  $('voice-engine').textContent = missing ? '音声データの修復が必要です' : event.selected && !event.ready ? 'OBS 音声切断' :
    (event.selected ? '音声出力 · OBS' : '読み上げ')+' · '+voices[event.voice]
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
  $('motion-note').hidden = scene.expression === 'neutral' && !scene.pose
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
  socket = new WebSocket('ws://' + location.host + (speaker ? '/sound' : overlay ? '/watch' : '/control'))
  socket.onmessage = ({data}) => {
    const event = JSON.parse(data)
    if (event.type === 'ready') setup(event)
    if (event.type === 'live') live.update(event)
    if (event.type === 'authorize') live.authorize(event.url)
    if (event.type === 'output') showOutput(event)
    if (event.type === 'scene') {
      document.documentElement.classList.add('connected')
      $('connection').textContent = 'ローカル接続'
      display(event)
    }
    if (event.type === 'queue') {
      currentId = event.id
      busy = Boolean(event.phase)
      buttonText()
      live.queue(event)
    }
    if (event.type === 'say') {
      player.play(event,clip)
      if (event.file) clip = null
    }
    if (event.type === 'cancel') player.stop(event.id)
    if (event.type === 'error') notify(event.message)
  }
  socket.onclose = event => {
    if (speaker) {
      player.stop()
      return setTimeout(connect,1500)
    }
    stage?.disconnect()
    if (captionsOnly) $('stage').querySelector('p').textContent = ''
    document.documentElement.classList.remove('connected')
    $('connection').textContent = '切断'
    if (!overlay) {
      capabilities = null
      live.disconnect()
      busy = false
      buttonText()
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
  player.stop()
  clip = null
  stopCamera?.()
  stopCamera = null
  stopVts?.()
  micOff()
  $('source').value = 'idle'
}

async function importAvatar(format,bytes,name) {
  if (!formats.includes(format)) throw new Error('対応形式は .'+formats.join('、.')+' です。')
  if (!bytes.byteLength || bytes.byteLength > 64*1024*1024) throw new Error('モデルは64 MBまでです。')
  const owner = capabilities
  if (!owner) throw new Error('操作画面に接続してください。')
  const notice = await stage.prepare(format,bytes)
  try {
    if (owner !== capabilities) throw new Error()
    const response = await fetch('/api/avatar/'+format,{
      method:'POST',headers:{'X-Studio':owner.session},body:bytes
    })
    if (!response.ok || !(await response.text())) throw new Error()
    filename = name
    $('name').textContent = name
    if (notice) notify(notice)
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

function soundOn() {
  audio.enable().catch(() => notify('ブラウザの音声出力を許可してください。'))
}

function silence() {
  player.stop()
  clip = null
  send('silence')
}

function talk(text,mode) {
  if (!capabilities) return notify('操作画面に接続してください。')
  if (!text) return notify('テキストを入力してください。')
  if (mode !== 'kit') soundOn()
  busy = true
  buttonText()
  send('talk',{mode,text})
}

function buttonText() {
  const mode = $('mode').value
  $('play').classList.toggle('busy',busy)
  $('play').querySelector('span').textContent = busy ? '停止' : mode === 'voice' ? '話す' : mode === 'kit' ? '送信' : '応答'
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
  $('voice').onchange = () => $('voice').value === 'install' ? send('installVoices') : send('voice',$('voice').value)
  $('speak').onsubmit = event => {
    event.preventDefault()
    if (busy) { if (currentId) { player.stop(currentId); send('skip',currentId) } return }
    talk($('text').value.trim(),$('mode').value)
  }
  $('text').onkeydown = event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) $('speak').requestSubmit()
  }
  $('captions').onchange = () => send('captions',$('captions').checked)
  $('audio').onclick = () => $('clip').click()
  $('clip').onchange = () => {
    const file = $('clip').files[0]
    $('clip').value = ''
    if (!file) return
    if (file.size > 32*1024*1024) return notify('音声ファイルは32 MBまでです。')
    if (busy) return notify('読み上げの終了を待ってください。')
    clip = file
    talk('音声ファイル','file')
  }
  window.addEventListener('pagehide', () => {stopDevices(); audio.close()})
}

if (overlay) {
  document.title = speaker ? 'AIVTuber · OBS 専用音声' : 'AIVTuber · 透過出力'
  if (speaker) {
    $('controls').hidden = true
    addEventListener('click',soundOn)
    addEventListener('pagehide',() => {player.stop(); audio.close()})
  }
} else studioControls()
connect()
