import { createServer } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { once } from 'node:events'
import { readFile, access } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import { expressions, formats, sources, pose } from '../src/pose.js'
import { listenTracker, ports } from './tracking.mjs'
import { speech, ask, forwardSpeech, hasAppleModel, installVoices } from './voice.mjs'
import { chibiVoices, hasChibi } from './chibi.mjs'
import { createTurns } from './turns.mjs'
import { createLive } from './live.mjs'
import { obsCollection } from '../tools/obs.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.svg':'image/svg+xml','.wasm':'application/wasm','.woff2':'font/woff2'}
const camera = resolve(root,'upstream/mesh-avatar-studio/vendor/mediapipe/face_landmarker.task')
const repair = '「声」で音声データを取得・修復してください。'
const usesVoice = mode => mode !== 'file' && mode !== 'kit'

function staticFile(path) {
  if (['/','/stage','/audio'].includes(path)) return resolve(root,'dist/index.html')
  if (/^\/assets\/[\w.-]+\.(js|css|svg|woff2|wasm)$/.test(path)) return resolve(root,'dist'+path)
  if (path === '/vision/face.task') return camera
  if (/^\/vision\/vision_wasm_(nosimd_)?internal\.(js|wasm)$/.test(path))
    return resolve(root,'node_modules/@mediapipe/tasks-vision/wasm',path.split('/').pop())
}

async function messageBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 8192) return null
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString())
  const text = typeof value?.text === 'string' && value.text.trim()
  return text && text.length <= 500 ? {text,voice:value.voice} : null
}

function send(ws, event) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event))
}

export async function startStudio(port,options) {
  const clients = new WebSocketServer({noServer:true, maxPayload:8192})
  let controller, tracker, asset, poseTimer, levelTimer, url
  let speaker, toObs = false, captions = true
  const voices = [process.platform === 'darwin' ? 'kyoko' : 'browser']
  if (await hasChibi()) voices.push(...chibiVoices)
  let voice = voices[0], installing = false
  const sink = () => toObs ? speaker?.ready && speaker : controller
  const outputState = () => ({selected:toObs,ready:Boolean(speaker?.ready && voice !== 'browser' && voices.includes(voice)),voices,voice,installing})
  function announceOutput() { send(controller,{type:'output',...outputState()}) }
  function disableChibi() {
    voices.splice(1)
    turns.drop(item => usesVoice(item.mode) && chibiVoices.includes(item.voice),repair)
    if (toObs && !voices.includes(voice)) live.stopChat('音声データを修復してから自動応答を再開してください。')
  }
  async function prepareVoices() {
    if (installing) return announceOutput()
    installing = true
    announceOutput()
    try {
      await installVoices()
      if (!await hasChibi()) throw new Error()
      voices.splice(1,voices.length-1,...chibiVoices)
    } catch {
      disableChibi()
      send(controller,{type:'error',message:'音声を取得できません。ネットワークと保存先を確認してください。'})
    } finally {
      installing = false
      announceOutput()
    }
  }
  const scene = {type:'scene', source:'idle', expression:'neutral', zoom:1,
    model:null, caption:'', level:0, gesture:null, pose:null, viewers:0}
  const apple = await hasAppleModel()
  const hasCamera = await access(camera).then(() => true, () => false)
  const models = [apple && 'apple',process.env.LOCAL_MODEL && 'chat'].filter(Boolean)
  function draw(update) {
    if (update.caption && !captions) update.caption = ''
    Object.assign(scene,update)
    publish()
  }
  const turns = createTurns({
    getVoice:() => voice,
    send:event => send(controller,event),
    play:event => {
      if (!sink()) throw new Error()
      send(sink(),event)
    },
    reset(id) {
      send(sink(),{type:'cancel',id})
      draw({gesture:null,caption:'',level:0})
    }
  })
  const live = createLive({send:event => send(controller,event),turns,models,options,outputState,url:() => url})

  function publish() {
    for (const client of clients.clients) {
      if (client === speaker) continue
      if (client.bufferedAmount > 256 * 1024) client.terminate()
      else send(client, scene)
    }
  }
  function receivePose(frame) {
    scene.pose = frame
    clearTimeout(poseTimer)
    poseTimer = setTimeout(() => { scene.pose = null; publish() }, 750)
    publish()
  }
  function setSource(source) {
    clearTimeout(poseTimer)
    tracker?.close()
    tracker = null
    scene.pose = null
    scene.source = source
    if (Object.hasOwn(ports,source)) {
      const socket = listenTracker(source, frame => {
        if (tracker === socket) receivePose(frame)
      }, () => {
        if (tracker !== socket) return
        send(controller,{type:'error',message:`UDP ${ports[source]} を開けません。ほかのアプリの使用状況を確認してください。`})
        setSource('idle')
        publish()
      })
      tracker = socket
      socket.once('listening', publish)
    } else publish()
  }
  function control(data, binary) {
    if (binary) throw new Error()
    const {type,value} = JSON.parse(data.toString())
    if (type === 'live' && typeof value?.action === 'string') {
      live.run(value)
      return
    }
    if (type === 'playback' && !toObs) return turns.playback(value,draw)
    if (type === 'installVoices') return prepareVoices()
    if (type === 'voice') {
      if (!voices.includes(value) || (toObs && value === 'browser')) {
        announceOutput()
        return send(controller,{type:'error',message:'この出力では選択した音声を使えません。'})
      }
      voice = value
      return announceOutput()
    }
    if (type === 'output' && typeof value === 'boolean') {
      if (turns.busy() || (value && !outputState().ready) || !live.canSwitch()) {
        announceOutput()
        return send(controller,{type:'error',message:'発話と配信を停止し、OBS の専用音声を確認してください。'})
      }
      toObs = value
      return announceOutput()
    }
    if (type === 'captions' && typeof value === 'boolean') {
      captions = value
      if (!value) draw({caption:''})
      return
    }
    if (type === 'silence') {
      turns.clear('発話と待ちを停止しました。')
      return live.stopChat()
    }
    if (type === 'skip') return turns.skip(value)
    if (type === 'talk' || type === 'practice') {
      if (type === 'practice' && !live.practicing()) throw new Error()
      const mode = value.mode
      if (usesVoice(mode) && !voices.includes(voice)) {
        turns.report()
        return send(controller,{type:'error',message:repair})
      }
      if (!sink() || (toObs && !usesVoice(mode))) {
        turns.report()
        return send(controller,{type:'error',message:'OBS の専用音声を確認してください。音声ファイルと外部転送は手元の出力専用です。'})
      }
      const modes = type === 'practice' ? ['sample',...models] : ['voice','file','kit','airi',...models]
      if (!modes.includes(mode) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 500) throw new Error()
      if (!turns.submit({text:value.text.trim(),mode,source:type === 'practice' ? 'practice' : 'manual'})) {
        turns.report()
        send(controller,{type:'error',message:'コメントの内容または待ち件数を確認してください。'})
      }
      return
    }
    if (type === 'source' && sources.includes(value)) return setSource(value)
    if (type === 'pose' && scene.source === 'camera') {
      const frame = pose(value)
      if (!frame) throw new Error()
      return receivePose(frame)
    }
    if (type === 'expression' && expressions.includes(value)) scene.expression = value
    else if (type === 'zoom' && Number.isFinite(value) && value >= .6 && value <= 1.8) scene.zoom = value
    else if (type === 'caption' && typeof value === 'string' && value.length <= 500) scene.caption = value
    else if (type === 'level' && Number.isFinite(value) && value >= 0 && value <= 1) {
      scene.level = value
      clearTimeout(levelTimer)
      if (value) levelTimer = setTimeout(() => { scene.level = 0; publish() }, 600)
    } else if (type === 'resetModel') {
      asset = null
      scene.model = null
      scene.zoom = 1
    } else throw new Error()
    publish()
  }
  clients.on('connection',(client,req) => {
    client.on('error', () => client.terminate())
    if (req.url === '/control') {
      if (controller) return client.close(1008,'Studio already open')
      controller = client
      client.session = crypto.randomUUID()
      send(controller,{type:'ready',session:client.session,apple,camera:hasCamera,
        airi:process.env.AIRI === '1', kit:Boolean(process.env.AITUBER_KEY && process.env.AITUBER_RECEIVER),
        llm:Boolean(process.env.LOCAL_MODEL)})
      live.publish()
      announceOutput()
      client.on('message',(data,binary) => {
        try { control(data,binary) }
        catch { send(client,{type:'error', message:'操作の形式または値が正しくありません。'}) }
      })
      client.on('close',() => {
        controller = null
        turns.clear()
        live.disconnect()
        captions = true
        clearTimeout(levelTimer)
        scene.level = 0
        scene.caption = ''
        setSource('idle')
      })
    } else if (req.url === '/sound') {
      if (speaker) return client.close(1008,'Audio already open')
      speaker = client
      send(client,{type:'ready'})
      client.on('message',data => {
        try {
          const {type,value} = JSON.parse(data.toString())
          if (type === 'audioReady') {
            client.ready = true
            announceOutput()
          } else if (type === 'playback' && sink() === client) turns.playback(value,draw)
        } catch { client.close(1008,'Invalid playback event') }
      })
      client.on('close',() => {
        speaker = null
        if (toObs) {
          turns.clear('OBS の専用音声が切断されました。')
          live.stopChat('OBS の専用音声が切断されました。再接続して自動応答を開始してください。')
        }
        announceOutput()
      })
    } else {
      scene.viewers++
      client.on('message',() => client.close(1008,'Read only'))
      client.on('close',() => { scene.viewers--; publish() })
    }
    publish()
  })

  function local(req) {
    return 'http://' + req.headers.host === url && (!req.headers.origin || req.headers.origin === url)
  }
  const http = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',`default-src 'self'; frame-ancestors 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ${url.replace('http:','ws:')} data: blob: ws://127.0.0.1:8001 ws://127.0.0.1:18888; img-src 'self' data: blob: https://yt3.ggpht.com https://yt3.googleusercontent.com; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:`)
    const reply = (status, body, type='text/plain; charset=utf-8') => {
      res.writeHead(status,{'Content-Type':type}).end(body)
    }
    if (!local(req)) return reply(403)
    const path = req.url.split('?')[0]
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/obs/AIVTuber.json') {
        res.setHeader('Content-Disposition','attachment; filename="AIVTuber.json"')
        return reply(200,JSON.stringify(obsCollection(url)),'application/json')
      }
      if (asset && path === '/avatar/'+scene.model.id) return reply(200,asset,'application/octet-stream')
      const file = staticFile(path)
      if (!file) return reply(404)
      try {
        const data = await readFile(file)
        const body = path === '/stage' || path === '/audio' ? data.toString().replace('<html ', '<html class="overlay" ') : data
        return reply(200,body,mime[extname(file)] ?? 'application/octet-stream')
      } catch { return reply(404) }
    }
    if (req.method !== 'POST') return reply(405)
    if (path.startsWith('/api/avatar/')) {
      const owner = controller
      if (!owner || req.headers['x-studio'] !== owner.session) return reply(403)
      const format = path.slice('/api/avatar/'.length)
      const size = Number(req.headers['content-length'])
      if (!formats.includes(format) || !Number.isInteger(size) || size < 10) return reply(400)
      if (size > 64*1024*1024) return reply(413)
      const bytes = await buffer(req).catch(() => null)
      if (bytes?.length !== size) return reply(400)
      if (owner !== controller || owner.readyState !== WebSocket.OPEN) return reply(409)
      asset = bytes
      scene.model = {format, id:crypto.randomUUID()}
      scene.zoom = 1
      publish()
      return reply(200,scene.model.id)
    }
    const body = await messageBody(req).catch(() => null)
    if (!body) return reply(400,'1〜500文字のテキストを入力してください。')
    const {text} = body
    try {
      if (path === '/api/say') {
        if (!controller) return reply(409,'操作画面を開いてください。')
        if (!voices.includes(voice)) return reply(503,repair)
        if (!sink()) return reply(409,'OBS の専用音声を確認してください。')
        if (!turns.submit({text,mode:'voice',source:'api'})) return reply(429,'発話の待ち件数が上限です。')
        return reply(202)
      }
      const request = new AbortController()
      res.once('close',() => { if (!res.writableEnded) request.abort() })
      if (path === '/api/voice') {
        const selected = body.voice === undefined ? voice : body.voice
        if (chibiVoices.includes(selected) && !voices.includes(selected)) return reply(503,repair)
        if (!voices.includes(selected) || selected === 'browser') return reply(400,'音声を確認してください。')
        try {
          return reply(200,await speech(text,request.signal,selected),'audio/wav')
        } catch (error) {
          if (request.signal.aborted || !chibiVoices.includes(selected) || await hasChibi()) throw error
          reply(503,repair)
          disableChibi()
          announceOutput()
          return send(controller,{type:'error',message:repair})
        }
      }
      if (path === '/api/kit') { await forwardSpeech(text,request.signal); return reply(202) }
      if (path === '/api/airi' || path === '/api/chat' || (apple && path === '/api/apple')) return reply(200,await ask(text,path,request.signal))
      return reply(404)
    } catch {
      return reply(502,'接続先の起動状態と設定を確認してください。')
    }
  })
  http.on('upgrade',(req,socket,head) => {
    if (!local(req) || req.headers.origin !== url || !['/control','/watch','/sound'].includes(req.url)) return socket.destroy()
    clients.handleUpgrade(req,socket,head,ws => clients.emit('connection',ws,req))
  })
  http.listen(port,'127.0.0.1')
  await once(http,'listening')
  url = 'http://127.0.0.1:' + http.address().port
  return {
    url,
    close() {
      live.close()
      turns.clear()
      clearTimeout(levelTimer)
      clearTimeout(poseTimer)
      tracker?.close()
      tracker = null
      for (const ws of clients.clients) ws.terminate()
      clients.close()
      http.closeAllConnections()
      return new Promise(resolve => http.close(resolve))
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const studio = await startStudio(Number(process.env.PORT || 4173))
  console.log('AIVTuber  ' + studio.url + '\nOBS       ' + studio.url + '/stage')
}
