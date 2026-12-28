import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once,EventEmitter } from 'node:events'
import { createLive } from '../server/live.mjs'
import { createTurns } from '../server/turns.mjs'
import { fakeYouTube,schedule } from './live-fixture.mjs'
import { fakeObs } from './obs-fixture.mjs'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(),'aivtuber-show-'))
  const yt = fakeYouTube(dir)
  const obs = await fakeObs()
  const events = new EventEmitter()
  let state
  const output = {selected:true,ready:true}
  const turns = createTurns({send(){},reset(){},play(){}})
  const live = createLive({
    options:{...yt.options,...obs.options},url:() => obs.url,outputState:() => output,turns,models:['apple'],
    send:event => {
      if (event.type === 'live') state = event
      events.emit(event.type,event)
    }
  })
  t.after(async () => { turns.clear(); live.close(); await obs.close(); await rm(dir,{recursive:true,force:true}) })
  const run = (action,extra) => live.run({action,channelId:yt.channelId,id:state?.program?.id,
    streamId:state?.program?.streamId,checked:true,privacy:state?.program?.privacy,...extra})
  async function login() {
    const confirm = once(events,'authorize')
    const connecting = run('login')
    const [{url}] = await confirm
    const params = new URL(url).searchParams
    const callback = new URL(params.get('redirect_uri'))
    callback.search = new URLSearchParams({state:params.get('state'),code:'offline'})
    await fetch(callback)
    await connecting
  }
  await login()
  await run('create',schedule())
  await run('createStream',{title:'専用の送信先'})
  await run('bind',{streamId:yt.streams[0].id})
  assert.equal(state.program.state,'ready')
  assert.equal(state.program.chatId,undefined)
  yt.before = ({path}) => {
    if (path === 'liveStreams') yt.streams[0].status.streamStatus = obs.active ? 'active' : 'ready'
  }
  return {run,yt,obs,events,output,login,state:() => state}
}

test('preview and live are separate confirmations, ending is verified on both sides', async t => {
  const {run,yt,obs,state} = await setup(t)
  await run('preview',{checked:false})
  assert.equal(obs.active,false)
  await run('start')
  assert.equal(obs.active,false)
  await run('preview')
  assert.equal(state().program.state,'testing')
  assert.ok(state().managed && state().obs.owned && obs.active)
  await run('start',{privacy:'public'})
  assert.equal(state().program.state,'testing')
  await run('start')
  assert.equal(state().program.state,'live')
  assert.equal(state().chat,undefined)
  await run('end')
  assert.equal(state().program.state,'complete')
  assert.equal(obs.active,false)
  assert.equal(state().managed,false)
  assert.deepEqual(yt.calls.filter(c => c.path.endsWith('/transition')).map(c => c.params.broadcastStatus),
    ['testing','live','complete'])
})

test('refuse missing audio, shared streams, auto start, a changed audience and another channel before sending', async t => {
  const {run,yt,obs,state,output} = await setup(t)
  output.ready = false
  await run('preview')
  assert.match(state().message,/専用音声/)
  output.ready = true
  yt.events.push({...structuredClone(yt.events[0]),id:'other'})
  await run('preview')
  assert.match(state().message,/別の配信枠/)
  yt.events.pop()
  yt.events[0].contentDetails.enableAutoStart = true
  await run('preview')
  assert.match(state().message,/公開設定/)
  yt.events[0].contentDetails.enableAutoStart = false
  yt.events[0].status.selfDeclaredMadeForKids = true
  await run('preview')
  assert.match(state().message,/公開設定/)
  await run('preview',{channelId:'other'})
  assert.match(state().message,/チャンネル/)
  assert.equal(obs.calls.includes('StartStream'),false)
})

test('a lost live transition response is reconciled without a second command', async t => {
  const {run,yt,state} = await setup(t)
  await run('preview')
  yt.before = call => {
    if (call.params.broadcastStatus === 'live') {
      yt.events[0].status.lifeCycleStatus = 'live'
      throw new Error('Simulate network loss')
    }
  }
  await run('start')
  assert.equal(state().program.state,'live')
  assert.equal(yt.calls.filter(c => c.params.broadcastStatus === 'live').length,1)
  await run('end')
})

test('YouTube ending independently disarms the chat and refreshes the live label', {timeout:5000},async t => {
  const {run,yt,state,events,obs} = await setup(t)
  await run('preview')
  await run('start')
  const updated = new Promise(resolve => events.on('live',event => {
    if (event.program?.state === 'complete') resolve()
  }))
  yt.before = ({path}) => {
    if (path === 'liveChat/messages') {
      yt.events[0].status.lifeCycleStatus = 'complete'
      return Response.json({offlineAt:'now'})
    }
  }
  await run('auto',{mode:'apple'})
  await updated
  assert.equal(state().chat,undefined)
  assert.equal(state().program.state,'complete')
  await run('stopVideo')
  assert.equal(obs.active,false)
  assert.equal(state().managed,false)
  assert.match(state().message,/YouTube の終了と OBS の停止を確認/)
})

test('each half of shutdown remains operable after the other fails', async t => {
  for (const side of ['obs','youtube']) {
    const {run,yt,obs,state} = await setup(t)
    await run('preview')
    await run('start')
    if (side === 'obs') obs.fail = 'StopStream'
    else yt.before = ({params}) => {
      if (params.broadcastStatus === 'complete') return Response.json({error:{}},{status:403})
    }
    await run('end')
    assert.equal(obs.active,side === 'obs')
    assert.equal(state().program.state,side === 'obs' ? 'complete' : 'live')
    assert.match(state().message,/未確認/)
    obs.fail = yt.before = undefined
    await run(side === 'obs' ? 'stopVideo' : 'end')
    assert.equal(obs.active,false)
    assert.equal(state().program.state,'complete')
    assert.match(state().message,/YouTube の終了と OBS の停止を確認/)
    assert.equal(state().managed,false)
  }
})

test('cancel during a pending preview stops only that OBS output and rechecks the selected event', async t => {
  const {run,yt,obs,state} = await setup(t)
  const read = Promise.withResolvers()
  yt.before = ({path}) => {
    if (path === 'liveStreams' && obs.active) read.resolve()
  }
  const preview = run('preview')
  await read.promise
  await run('cancelPreview')
  await preview
  assert.equal(obs.active,false)
  assert.equal(obs.calls.filter(c => c === 'StopStream').length,1)
  assert.equal(state().program.state,'ready')
  assert.equal(yt.calls.at(-1).path,'liveBroadcasts')
  assert.match(state().message,/中断/)
})

test('preview stops its OBS stream if testing is rejected', async t => {
  const {run,yt,obs} = await setup(t)
  yt.before = ({path,params}) => {
    if (path === 'liveStreams' && obs.active) yt.streams[0].status.streamStatus = 'active'
    if (params.broadcastStatus === 'testing') return Response.json({error:{}},{status:403})
  }
  await run('preview')
  assert.equal(obs.active,false)
  assert.equal(obs.calls.filter(c => c === 'StopStream').length,1)
  assert.ok(!yt.calls.some(c => c.params.broadcastStatus === 'complete'))
})

test('cancelling during the OBS start acknowledgement still results in a verified stop', {timeout:4000},async t => {
  const {run,obs,state} = await setup(t)
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  obs.response = async name => {
    if (name === 'StartStream') {
      started.resolve()
      await release.promise
    }
    return true
  }
  const preview = run('preview')
  await started.promise
  await run('cancelPreview')
  release.resolve()
  await preview
  assert.equal(obs.active,false)
  assert.match(state().message,/中断/)
})

test('the profile is checked after the final YouTube lookup and blocks a mid-check switch', async t => {
  const {run,yt,obs,state} = await setup(t)
  await run('checkObs')
  yt.before = ({path}) => { if (path === 'liveStreams') obs.profile = 'other' }
  await run('preview')
  assert.match(state().message,/プロファイル/)
  assert.ok(!obs.calls.includes('StartStream'))
})

test('losing the audio source during the last broadcast lookup prevents testing and stops OBS', async t => {
  const {run,yt,obs,output,state} = await setup(t)
  yt.before = ({path}) => {
    if (!obs.active) return
    if (path === 'liveStreams') yt.streams[0].status.streamStatus = 'active'
    if (path === 'liveBroadcasts') output.ready = false
  }
  await run('preview')
  assert.equal(yt.calls.some(c => c.path.endsWith('/transition')),false)
  assert.equal(obs.active,false)
  assert.match(state().message,/専用音声/)
})

test('losing audio after the live write reports both the on-air state and the failure, and still permits ending', async t => {
  const {run,yt,output,state} = await setup(t)
  await run('preview')
  yt.before = ({params}) => { if (params.broadcastStatus === 'live') output.ready = false }
  await run('start')
  assert.equal(state().program.state,'live')
  assert.match(state().message,/専用音声/)
  yt.before = ({params}) => {
    if (params.broadcastStatus === 'complete') delete yt.events[0].contentDetails.boundStreamId
  }
  await run('end')
  assert.equal(state().program.state,'complete')
  assert.match(state().message,/終了と OBS の停止を確認/)
})

test('mute and failed manual rechecks stop automatic replies until explicit recovery', {timeout:4000}, async t => {
  const {run,obs,state,events} = await setup(t)
  await run('preview')
  await run('start')
  await run('auto',{mode:'apple'})
  assert.ok(state().chat)
  const halted = new Promise(resolve => events.on('live',event => {
    if (!event.obs.verified && !event.chat) resolve()
  }))
  obs.event('InputMuteStateChanged',{inputName:'AIVTuber voice',inputMuted:true},8)
  await halted
  assert.ok(obs.active)
  await run('auto',{mode:'apple'})
  assert.equal(state().chat,undefined)
  await run('checkObs')
  await run('auto',{mode:'apple'})
  assert.ok(state().chat)
  obs.muted = true
  await run('checkObs')
  assert.equal(state().chat,undefined)
  assert.equal(state().obs.verified,false)
  await run('end')
})

test('after signing back in the current output is associated only with its original event', async t => {
  const {run,yt,obs,state,login} = await setup(t)
  await run('preview')
  const original = state().program.id
  yt.events.push({...structuredClone(yt.events[0]),id:'other'})
  await run('logout')
  assert.equal(state().program,undefined)
  await login()
  assert.equal(state().program.id,original)
  await run('select',{id:'other'})
  assert.equal(state().program.id,original)
  assert.equal(state().managed,true)
  await run('stopVideo')
  assert.equal(obs.active,false)
})
