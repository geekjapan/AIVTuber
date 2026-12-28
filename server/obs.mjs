import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { LiveError } from './google-auth.mjs'

const digest = input => createHash('sha256').update(input).digest('base64')
const offline = () => new LiveError('OBS に接続できません。WebSocket の認証とポートを確認してください。')
const config = 2, scenes = 4, inputs = 8, outputs = 64, sceneItems = 128
const eventSubscriptions = config | scenes | inputs | outputs | sceneItems

function outputChanged({eventType:type,eventData:data}) {
  if (/^Current(Profile|SceneCollection|ProgramScene)Chang/.test(type)) return true
  if (type === 'SceneNameChanged') return data.oldSceneName === 'AIVTuber'
  if (type === 'SceneItemEnableStateChanged') return data.sceneName === 'AIVTuber' && !data.sceneItemEnabled
  if (type === 'SceneItemRemoved') return data.sceneName === 'AIVTuber'
  const input = data?.oldInputName ?? data?.inputName
  if (input !== 'AIVTuber stage' && input !== 'AIVTuber voice') return false
  if (['InputSettingsChanged','InputRemoved','InputNameChanged'].includes(type)) return true
  return input === 'AIVTuber voice' && (
    (type === 'InputMuteStateChanged' && data.inputMuted) ||
    (type === 'InputVolumeChanged' && !(data.inputVolumeMul > 0)) ||
    (type === 'InputAudioTracksChanged' && !data.inputAudioTracks?.['1']))
}

export function obsStudio({obsPassword = process.env.OBS_WS_PASSWORD,
  obsPort = Number(process.env.OBS_WS_PORT || 4455)} = {},changed) {
  const pending = new Map()
  let connection, connected = false, active, owned = false, reconnecting = false, uncertain = false
  let revision = 0, checked, stopped = 0, started = 0
  const status = () => ({configured:Boolean(obsPassword),connected,active,owned,reconnecting,uncertain,verified:checked === revision})
  function close() {
    const ws = connection
    if (owned || active) uncertain = true
    revision++
    connection = active = undefined
    owned = connected = reconnecting = false
    ws?.terminate()
    for (const task of pending.values()) task.reject(offline())
    pending.clear()
    changed()
  }
  async function connect() {
    if (connected) return
    if (connection || !obsPassword || !Number.isInteger(obsPort) || obsPort<1 || obsPort>65535) throw offline()
    const ws = connection = new WebSocket('ws://127.0.0.1:'+obsPort,{handshakeTimeout:5000,maxPayload:256*1024})
    const {promise,resolve,reject} = Promise.withResolvers()
    const timer = setTimeout(() => reject(offline()),6000)
    ws.on('error',() => ws.terminate())
    ws.on('close',() => {
      if (connection === ws) close()
      reject(offline())
    })
    ws.on('message',raw => {
      if (connection !== ws) return
      try {
        const {op,d} = JSON.parse(raw.toString())
        if (op === 0) {
          const {salt,challenge} = d.authentication
          if (!salt || !challenge || connected) throw offline()
          const authentication = digest(digest(obsPassword+salt)+challenge)
          ws.send(JSON.stringify({op:1,d:{rpcVersion:1,authentication,eventSubscriptions}}))
        } else if (op === 2 && d.negotiatedRpcVersion === 1) {
          connected = true
          resolve()
        } else if (op === 7) {
          const task = pending.get(d.requestId)
          if (!task) return
          if (d.requestStatus.result && d.requestType === task.name) task.resolve(d.responseData)
          else task.reject(new LiveError('OBS が '+task.name+' を受け付けませんでした。シーンと配信設定を確認してください。'))
        } else if (op === 5 && d.eventType === 'StreamStateChanged') {
          const {outputActive,outputState} = d.eventData
          active = outputActive
          reconnecting = outputState === 'OBS_WEBSOCKET_OUTPUT_RECONNECTING'
          if (outputState === 'OBS_WEBSOCKET_OUTPUT_STARTED') started++
          if (outputState === 'OBS_WEBSOCKET_OUTPUT_STOPPED') {
            owned = uncertain = false
            stopped++
          }
          changed()
        } else if (op === 5 && outputChanged(d)) {
          revision++
          changed()
        }
      } catch { ws.terminate() }
    })
    try { await promise }
    catch (error) {
      if (connection === ws) close()
      throw error
    } finally { clearTimeout(timer) }
  }
  async function request(name,requestData) {
    if (!connected || connection?.readyState !== WebSocket.OPEN) throw offline()
    const requestId = crypto.randomUUID()
    const task = Promise.withResolvers()
    pending.set(requestId,{...task,name})
    const timer = setTimeout(() => task.reject(new LiveError('OBS の操作結果が不明です。OBS の表示で確認してください。','timeout')),5000)
    try {
      connection.send(JSON.stringify({op:6,d:{requestType:name,requestId,requestData}}))
      return await task.promise
    } finally {
      pending.delete(requestId)
      clearTimeout(timer)
    }
  }
  async function read() {
    const data = await request('GetStreamStatus')
    if (typeof data?.outputActive !== 'boolean') throw offline()
    active = data.outputActive
    reconnecting = data.outputReconnecting
    if (!active && !reconnecting) uncertain = false
    return active
  }
  async function inspect(url) {
    await connect()
    const before = revision
    const [profile,collection,scene] = await Promise.all([
      request('GetProfileList'),request('GetSceneCollectionList'),request('GetCurrentProgramScene'),read()
    ])
    if (profile.currentProfileName !== 'AIVTuber' || collection.currentSceneCollectionName !== 'AIVTuber' ||
        (scene.sceneName ?? scene.currentProgramSceneName) !== 'AIVTuber')
      throw new LiveError('OBS のプロファイル、コレクション、シーンを AIVTuber に切り替えてください。')
    const voice = {inputName:'AIVTuber voice'}
    const [visual,sound,stageVisible,audible,mute,tracks,volume] = await Promise.all([
      request('GetInputSettings',{inputName:'AIVTuber stage'}),request('GetInputSettings',voice),
      request('GetSourceActive',{sourceName:'AIVTuber stage'}),request('GetSourceActive',{sourceName:voice.inputName}),
      request('GetInputMute',voice),request('GetInputAudioTracks',voice),request('GetInputVolume',voice)
    ])
    if (visual.inputKind !== 'browser_source' || sound.inputKind !== 'browser_source' ||
        visual.inputSettings.url !== url+'/stage' || sound.inputSettings.url !== url+'/audio' ||
        !sound.inputSettings.reroute_audio || !stageVisible.videoActive || !audible.videoActive ||
        mute.inputMuted !== false || !tracks.inputAudioTracks?.['1'] || !(volume.inputVolumeMul > 0))
      throw new LiveError('OBS の映像・専用音声の URL、表示、ミュート、音声トラック1を確認してください。')
    if (before !== revision) throw new LiveError('OBS の設定が切り替わりました。もう一度確認してください。')
    checked = revision
  }
  async function waitFor(expected) {
    for (let i=0;i<20;i++) {
      if (await read() === expected) return
      await wait(500)
    }
    throw new LiveError('OBS の状態が確定しません。OBS で送信状態を確認してください。')
  }
  return {
    status,close,
    sending:() => connected && owned && active && !reconnecting && checked === revision,
    async check(url) {
      try { await inspect(url) }
      catch (error) {
        checked = undefined
        throw error
      } finally { changed() }
    },
    async start(signal,checkOutput) {
      if (owned || await read() || reconnecting) throw new LiveError('既に送出中の OBS は操作できません。')
      signal?.throwIfAborted()
      if (checked !== revision) throw new LiveError('開始直前に OBS の設定が変わりました。')
      checkOutput?.()
      const owner = connection
      const first = started, last = stopped
      try { await request('StartStream') }
      catch (error) {
        if (owner === connection && error.reason !== 'timeout') throw error
        const sending = owner === connection && await read().catch(() => undefined)
        if (!sending || first+1 !== started || last !== stopped || owner !== connection) {
          uncertain = true
          throw new LiveError('OBS の送出開始は未確認です。OBS で確認し、送出中なら OBS 側で停止してください。')
        }
      }
      if (owner !== connection || last !== stopped) throw offline()
      owned = true
      await waitFor(true)
      if (!owned || checked !== revision) throw new LiveError('OBS の送出開始とシーンを確認できませんでした。')
    },
    async stop() {
      if (!owned) throw new LiveError('この操作画面から開始した OBS 送出だけを停止できます。')
      if (await read()) {
        if (!owned) throw new LiveError('OBS の送出が切り替わりました。OBS で確認してください。')
        await request('StopStream')
        await waitFor(false)
      }
      owned = false
    }
  }
}
