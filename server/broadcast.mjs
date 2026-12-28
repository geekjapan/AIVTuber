import { setTimeout as wait } from 'node:timers/promises'
import { LiveError } from './google-auth.mjs'

function verify(current,expected) {
  if (!['id','streamId','privacy','title','record','kids'].every(key => current[key] === expected[key]) ||
      !current.streamId || current.autoStart || current.autoStop || !current.monitor)
    throw new LiveError('配信先または公開設定が変更されました。自動開始と自動停止がオフ、モニターがオンの枠を確認してください。')
}

export function broadcast({obs,url,outputState,update,sleep = wait}) {
  let owner, sending, phase
  function checkOutput() {
    const {ready,selected} = outputState()
    if (!ready || !selected) throw new LiveError('配信パネルで OBS 専用音声を選んでください。')
  }
  function checkTransmission() {
    checkOutput()
    if (!obs.sending()) throw new LiveError('OBS の送出と設定を確認し、「OBS を確認」を押してください。')
  }
  function requireOwner(event) {
    if (!owner || owner.id !== event.id || owner.streamId !== event.streamId)
      throw new LiveError('このアプリからプレビューを開始した枠を選んでください。')
  }
  function report(note) {
    phase = note
    update()
  }
  async function poll(read,done,signal) {
    for (let i=0;i<20;i++) {
      signal.throwIfAborted()
      const value = await read()
      signal.throwIfAborted()
      if (done(value)) return value
      await sleep(2000,undefined,{signal})
    }
    throw new LiveError('YouTube の状態を確認できません。一覧を更新し、YouTube Studio と OBS を確認してください。')
  }
  async function verifyDestination(api,event,preview) {
    checkOutput()
    if (!event.streamId) throw new LiveError('送信先が紐付けられていません。')
    const [current,stream,all] = await Promise.all([api.broadcast(event.id),api.stream(event.streamId),api.broadcasts()])
    verify(current,event)
    if (all.some(item => item.streamId === event.streamId && item.id !== event.id))
      throw new LiveError('別の配信枠と送信先が同じです。専用の送信先を用意してください。')
    if (!stream.reusable || stream.state === 'error') throw new LiveError('送信先の設定を確認してください。')
    await obs.check(url())
    if (preview) {
      if (!['ready','testing'].includes(current.state) || stream.state === 'active' || obs.status().active || obs.status().owned)
        throw new LiveError('この枠をプレビューできません。既に送出中の配信と準備状態を確認してください。')
    } else if (current.state !== 'testing' || stream.state !== 'active' || !obs.sending())
      throw new LiveError('プレビューと OBS の送出をもう一度確認してください。')
    checkOutput()
    return current
  }
  async function transition(api,event,target,signal) {
    function check() {
      signal.throwIfAborted()
      if (target !== 'complete') checkTransmission()
    }
    check()
    try {
      await api.transition(event.id,target,check)
    } catch (error) {
      if (error.reason !== 'network') throw error
    }
    return poll(() => api.broadcast(event.id),item => {
      check()
      if (target === 'complete' && item.state === 'complete') return true
      verify(item,event)
      if (item.state === 'revoked' || (item.state === 'complete' && target !== 'complete'))
        throw new LiveError('配信が終了または無効化されました。')
      return item.state === target
    },signal)
  }
  async function start(api,event,preview,channelId) {
    if (sending) throw new LiveError('開始処理中です。')
    if (!preview) requireOwner(event)
    const abort = sending = new AbortController()
    const {signal} = abort
    let requested = false
    try {
      report('送信先を確認中')
      const current = await verifyDestination(api,event,preview)
      signal.throwIfAborted()
      if (preview) {
        report('OBS 送出を開始中')
        requested = true
        await obs.start(signal,checkOutput)
        owner = {id:current.id,streamId:current.streamId,channelId}
        report('YouTube で映像を確認中')
        await poll(() => api.stream(current.streamId),stream => {
          checkTransmission()
          return stream.state === 'active'
        },signal)
        const latest = await api.broadcast(current.id)
        signal.throwIfAborted()
        checkTransmission()
        verify(latest,current)
        if (latest.state === 'testing') return latest
        if (latest.state !== 'ready') throw new LiveError('配信枠の状態が変わりました。一覧を更新してください。')
        report('プレビューを確認中')
        return await transition(api,current,'testing',signal)
      }
      report('YouTube の配信開始を確認中')
      return await transition(api,current,'live',signal)
    } catch (error) {
      if (requested && obs.status().owned) {
        report('OBS の送信を停止中')
        try { await obs.stop() }
        catch { throw new LiveError('プレビューを中止しました。OBS の停止は未確認です。OBS で送信を停止してください。') }
      }
      if (signal.aborted && !obs.status().uncertain) throw new LiveError('プレビューの準備を中断しました。')
      throw error
    } finally {
      if (sending === abort) sending = undefined
      report('')
    }
  }
  async function finish(api,event) {
    requireOwner(event)
    const latest = await api.broadcast(event.id)
    if (latest.state === 'complete') return latest
    if (latest.state !== 'live' || latest.streamId !== owner.streamId)
      throw new LiveError('本番の配信状態が確定しません。YouTube Studio を確認してください。')
    return transition(api,latest,'complete',new AbortController().signal)
  }
  return {
    start,finish,checkTransmission,
    phase:() => phase,
    ownedId:channelId => owner?.channelId === channelId ? owner?.id : undefined,
    owns:event => Boolean(event && owner?.id === event.id && owner?.streamId === event.streamId),
    cancel:() => sending?.abort(),
    release:() => { owner = undefined }
  }
}
