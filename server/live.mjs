import { googleAuth, LiveError } from './google-auth.mjs'
import { youtube } from './youtube.mjs'
import { receiveChat } from './youtube-chat.mjs'
import { obsStudio } from './obs.mjs'
import { broadcast } from './broadcast.mjs'

const publicEvent = event => {
  if (!event) return
  const {chatId,...summary} = event
  return summary
}

export function createLive({send,turns,models,options = {},outputState,url}) {
  const auth = googleAuth(options)
  let api, channel, program, broadcasts = [], streams = [], busy, message = ''
  let chat, listening, generation = 0
  const obs = obsStudio(options,() => {
    if (chat && !obs.sending()) {
      stopChat('OBS の送出を確認できないため、自動応答を停止しました。')
    }
    publish()
  })
  const service = broadcast({obs,url,outputState,update:publish})
  function publish() {
    send({type:'live',configured:auth.configured,channel,busy,message,chat,
      obs:obs.status(),phase:service.phase(),managed:service.owns(program),
      broadcasts:broadcasts.map(publicEvent),streams,program:publicEvent(program),pending:api?.pending()})
  }
  function stopChat(note) {
    generation++
    listening?.abort()
    chat = listening = undefined
    turns.drop(item => item.source === 'youtube',note)
    turns.pause(false)
    if (note) message = note
    publish()
  }
  async function startChat(client,mode) {
    if (!program || listening || !models.includes(mode)) throw new LiveError('端末内の応答モデルと配信枠を確認してください。')
    if (turns.busy()) throw new LiveError('練習や発話を終了してから開始してください。')
    const attempt = ++generation
    const selected = await client.broadcast(program.id)
    if (client !== api || attempt !== generation) return
    program = selected
    if (program.state !== 'live' || program.kids || !program.chatId) throw new LiveError('配信中でチャットが有効な枠が必要です。')
    service.checkTransmission()
    if (!service.owns(program)) throw new LiveError('この枠の OBS 送出を確認してください。')
    listening = new AbortController()
    const {signal} = listening
    chat = {ready:false,note:'過去の投稿を除外しています。'}
    receiveChat({api:client,program,channelId:channel.id,mode,turns,signal,status:next => {
      if (chat?.ready === next.ready && chat?.interval === next.interval && chat?.note === next.note) return
      chat = next
      publish()
    }}).catch(async error => {
      if (signal.aborted) return
      stopChat(error instanceof LiveError ? error.message : 'チャットの受信を停止しました。')
      if (error.reason === 'liveChatEnded' && program?.id === selected.id) {
        program = {...selected,state:'unknown'}
        publish()
        const result = await client.broadcast(selected.id).catch(() => null)
        if (result && api === client && program?.id === selected.id) {
          program = result
          publish()
        }
      }
    })
  }
  function disconnect() {
    service.cancel()
    stopChat()
    auth.disconnect()
    api?.close()
    api = channel = program = busy = undefined
    broadcasts = []
    streams = []
    message = ''
    publish()
  }
  async function stopVideo(client,end) {
    turns.clear('発話を停止しました。')
    stopChat()
    const event = program
    const failures = []
    if (end) {
      try {
        const result = await service.finish(client,event)
        if (client === api) program = result
      } catch {
        failures.push('YouTube の終了は未確認です。YouTube Studio で確認してください。')
      }
    }
    if (obs.status().owned) {
      try { await obs.stop() }
      catch { failures.push('OBS の停止は未確認です。OBS を確認してください。') }
    } else if (obs.status().active !== false) failures.push('OBS の状態が不明です。OBS 側で送信を確認してください。')
    if (!end && event && client && client === api) {
      const result = await client.broadcast(event.id).catch(() => null)
      if (client === api && result) program = result
      if (!result) failures.push('配信枠の状態を再取得してください。')
    }
    if (client !== api) return
    if (failures.length) message = failures.join(' ')
    else if (program?.state === 'complete') {
      service.release()
      message = 'YouTube の終了と OBS の停止を確認しました。'
    } else message = 'OBS の送信を停止しました。YouTube Studio で配信枠の状態を確認してください。'
  }
  async function refresh(client) {
    const [items,outputs] = await Promise.all([client.broadcasts(),client.streams()])
    if (api !== client) return
    broadcasts = items
    streams = outputs
    const restore = service.ownedId(channel.id)
    if (obs.status().owned && !restore) message = '別のチャンネルの OBS 送信が続いています。開始時のチャンネルで再接続してください。'
    const id = program?.id || restore
    if (id) {
      const selected = items.find(e => e.id === id) ?? await client.broadcast(id)
      if (api !== client) return
      if (obs.status().owned && !service.owns(selected)) throw new LiveError('送出中の枠と送信先が一致しません。')
      if (chat && (selected.state !== 'live' || selected.kids || selected.chatId !== program.chatId)) stopChat('配信状態が変わったため停止しました。')
      program = selected
    }
  }
  async function run(input) {
    const {action} = input
    if (action === 'off') return stopChat('自動応答を停止しました。')
    if (action === 'cancelPreview' && busy === 'preview') {
      service.cancel()
      return
    }
    if (action === 'pause' && listening) return turns.pause(Boolean(input.paused))
    if (action === 'logout' && (!busy || busy === 'login')) return disconnect()
    if (busy || typeof action !== 'string') return
    if (action === 'login' && !api) api = youtube(auth,options)
    const client = api
    if (!client && !['checkObs','stopVideo'].includes(action)) return
    busy = action
    message = ''
    publish()
    try {
      if (action === 'checkObs') {
        await obs.check(url())
        message = 'OBS のプロファイル、映像、専用音声を確認しました。'
      } else if (action === 'stopVideo' && input.checked && obs.status().owned) {
        await stopVideo(client,false)
      } else if (action === 'login' && !channel) {
        const {url,completed} = await auth.begin()
        if (client !== api) return
        send({type:'authorize',url})
        await completed
        if (client !== api) return
        const result = await client.connect()
        if (client !== api) return
        channel = result
        await refresh(client)
      } else {
        if (!channel || channel.id !== input.channelId) throw new LiveError('接続中のチャンネルを確認してください。')
        if (action === 'refresh') return await refresh(client)
        const confirmed = input.checked === true && program && program.id === input.id && program.streamId === input.streamId
        if (action === 'end' && confirmed && service.owns(program)) return await stopVideo(client,true)
        if (chat) throw new LiveError('自動応答を停止してから操作してください。')
        if (action === 'auto' && program && input.id === program.id) return await startChat(client,input.mode)
        if (action === 'preview' || action === 'start') {
          if (!confirmed || program.privacy !== input.privacy || turns.busy() || client.pending())
            throw new LiveError('配信枠と公開範囲を確認し、練習の発話を終了してください。')
          const result = await service.start(client,program,action === 'preview',channel.id)
          if (client === api) {
            program = result
            message = action === 'preview' ? 'YouTube Studio で映像と音声を確認してください。' : '配信を開始しました。'
          }
          return
        }
        if (obs.status().owned)
          throw new LiveError('送出中は配信枠を変更できません。')
        if (action === 'select') {
          const selected = await client.broadcast(input.id)
          if (client === api) program = selected
        } else if (action === 'acknowledge' && input.checked === true) {
          await refresh(client)
          if (client === api) await client.acknowledge()
        } else if (action === 'create' || action === 'createStream') {
          const result = await client[action](input)
          if (client !== api) return
          if (action === 'create') {
            program = result
            broadcasts = [result,...broadcasts]
            message = '配信枠を作成しました。送信先を選んでください。'
          } else {
            streams = [result,...streams]
            message = '送信先を作成しました。YouTube Studio で対応するキーを確認し、OBS に設定してください。'
          }
        } else if (action === 'bind' && program && program.id === input.id) {
          const updated = await client.bind(program.id,input.streamId)
          if (client !== api) return
          program = updated
          broadcasts = broadcasts.map(e => e.id === updated.id ? updated : e)
          message = '配信枠に送信先を紐付けました。'
        } else throw new LiveError('枠と操作を確認してください。')
      }
    } catch (error) {
      if (client !== api) return
      if ((action === 'preview' || action === 'start') && program) {
        const result = await client.broadcast(program.id).catch(() => null)
        if (client !== api) return
        program = result ?? {...program,state:'unknown'}
      }
      if ((action === 'login' && !channel) || error.reason === 'auth') disconnect()
      message = error instanceof LiveError ? error.message : '操作を完了できません。一覧を更新して確認してください。'
      publish()
    } finally {
      if (client === api) {
        busy = undefined
        publish()
      }
    }
  }
  return {run,publish,disconnect,stopChat,
    close() { disconnect(); obs.close() },
    canSwitch:() => !chat && !busy && !obs.status().owned,
    practicing:() => !chat && !busy && !obs.status().owned && program?.state !== 'live'}
}
