import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createSocket } from 'node:dgram'
import { WebSocket } from 'ws'
import { startStudio } from '../server/main.mjs'

async function openStudio(t) {
  const app = await startStudio(0)
  t.after(() => app.close())
  function connect(path) {
    const ws = new WebSocket(app.url.replace('http:','ws:') + path, {origin:app.url})
    ws.sendJSON = value => ws.send(JSON.stringify(value))
    return ws
  }
  return {connect, url:app.url}
}

function waitFor(ws, matches, ms = 2500) {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      ws.off('message',receive)
      reject(new Error('No matching studio event'))
    }, ms)
    function receive(data) {
      const event = JSON.parse(data)
      if (!matches(event)) return
      clearTimeout(timer)
      ws.off('message',receive)
      resolve(event)
    }
    ws.on('message',receive)
  })
}

test('only supported voices can be selected or synthesized', async t => {
  const {connect,url} = await openStudio(t)
  const control = connect('/control')
  const initial = await waitFor(control, e => e.type === 'output')
  assert.equal(initial.voice,process.platform === 'darwin' ? 'kyoko' : 'browser')
  const error = waitFor(control,e => e.type === 'error')
  control.sendJSON({type:'voice',value:'unknown'})
  await error
  for (const voice of ['install','other','browser',null,{}]) {
    const res = await fetch(url+'/api/voice',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({voice,text:'こんにちは'})})
    assert.equal(res.status,400)
  }
  const next = waitFor(control,e => e.type === 'say')
  control.sendJSON({type:'talk',value:{mode:'voice',text:'こんばんは'}})
  assert.equal((await next).voice,initial.voice)
})

test('OBS receives state on connect and reconnect, and cannot change it', async t => {
  const {connect} = await openStudio(t)
  const studio = connect('/control')
  await waitFor(studio, e => e.type === 'scene')
  const update = waitFor(studio,e => e.expression === 'smile')
  studio.sendJSON({type:'expression', value:'smile'})
  await update
  const obs = connect('/watch')
  assert.equal((await waitFor(obs,e => e.type === 'scene')).expression, 'smile')
  const closed = once(obs,'close')
  obs.sendJSON({type:'expression', value:'sad'})
  assert.equal((await closed)[0],1008)
  const fresh = connect('/watch')
  assert.equal((await waitFor(fresh,e => e.type === 'scene')).expression, 'smile')
  const invalid = waitFor(studio,e => e.type === 'error')
  studio.sendJSON({type:'expression',value:'invalid'})
  await invalid
  const reset = waitFor(fresh, e => e.expression === 'neutral')
  studio.sendJSON({type:'expression',value:'neutral'})
  await reset
})

test('local UDP reaches a viewer, expires and releases its port', async t => {
  const {connect} = await openStudio(t)
  const client = connect('/control')
  const obs = connect('/watch')
  await waitFor(client,e => e.type === 'scene')
  const ready = waitFor(client, e => e.source === 'osf' || e.type === 'error')
  client.sendJSON({type:'source',value:'osf'})
  const active = await ready
  assert.equal(active.source,'osf',active.message)
  const udp = createSocket('udp4')
  t.after(() => udp.close())
  const packet = Buffer.alloc(1785)
  packet.writeUInt8(1,28)
  packet.writeFloatLE(.625,1777)
  const face = waitFor(obs, e => e.pose?.mouth === .625)
  udp.send(packet,11573,'127.0.0.1')
  await face
  await waitFor(obs, e => e.pose === null)
  const off = waitFor(obs,e => e.source === 'idle')
  client.close()
  await off
  const probe = createSocket('udp4')
  t.after(() => probe.close())
  probe.bind(11573,'127.0.0.1')
  await once(probe,'listening')
})

test('only local studio clients can post bounded messages or read app files', async t => {
  const {connect,url} = await openStudio(t)
  const client = connect('/control')
  await waitFor(client,e => e.type === 'scene')
  const post = (text, origin = url) => fetch(url+'/api/say',{
    method:'POST', headers:{origin,'Content-Type':'application/json'}, body:JSON.stringify({text})
  })
  assert.equal((await post('hello','https://example.org')).status,403)
  assert.equal((await post(' ')).status,400)
  assert.equal((await post('x'.repeat(501))).status,400)
  const speech = waitFor(client, e => e.type === 'say')
  assert.equal((await post('こんにちは')).status,202)
  assert.equal((await speech).text,'こんにちは')
  assert.equal((await fetch(url+'/.git/config')).status,404)
  assert.equal((await fetch(url+'/server/main.mjs')).status,404)
  const alien = new WebSocket(url.replace('http:','ws:')+'/control',{origin:'https://example.org'})
  await once(alien, 'error')
})

test('a model is only replaced by the current controller and is released on reset', async t => {
  const {connect,url} = await openStudio(t)
  const studio = connect('/control')
  const ready = await waitFor(studio,e => e.type === 'ready')
  const obs = connect('/watch')
  await waitFor(obs,e => e.type === 'scene')
  const bytes = Buffer.from('test model transfer')
  const post = (token,format,body = bytes) => fetch(url+'/api/avatar/'+format,{
    method:'POST',headers:{origin:url,'X-Studio':token},body
  })
  assert.equal((await post('invalid','iki')).status,403)
  assert.equal((await post(ready.session,'zip')).status,400)
  assert.equal((await post(ready.session,'iki','')).status,400)
  const arrival = waitFor(obs,e => e.model?.format === 'iki')
  assert.equal((await post(ready.session,'iki')).status,200)
  const file = url+'/avatar/'+(await arrival).model.id
  assert.deepEqual(Buffer.from(await (await fetch(file)).arrayBuffer()),bytes)
  const cleared = waitFor(obs,e => !e.model)
  studio.sendJSON({type:'resetModel'})
  await cleared
  assert.equal((await fetch(file)).status,404)
  studio.close()
  await once(studio,'close')
  const fresh = connect('/control')
  const next = await waitFor(fresh,e => e.type === 'ready')
  assert.notEqual(next.session,ready.session)
  assert.equal((await post(ready.session,'vrm')).status,403)
})

test('a second accepted line waits for playback to finish and a late finish cannot skip it', async t => {
  const {connect,url} = await openStudio(t)
  const studio = connect('/control')
  await waitFor(studio, e => e.type === 'ready')
  const lines = []
  studio.on('message', data => {
    const event = JSON.parse(data)
    if (event.type === 'say') lines.push(event)
  })
  const post = text => fetch(url+'/api/say',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})
  })
  const first = waitFor(studio,e => e.type === 'say')
  assert.equal((await post('ひとつめ')).status,202)
  const {id} = await first
  assert.equal((await post('ふたつめ')).status,202)
  const synced = waitFor(studio,e => e.zoom === 1.2)
  studio.sendJSON({type:'zoom',value:1.2})
  await synced
  assert.deepEqual(lines.map(e => e.text),['ひとつめ'])
  const second = waitFor(studio,e => e.type === 'say')
  const finish = {type:'playback',value:{id,event:'finish'}}
  studio.sendJSON(finish)
  const next = await second
  assert.equal(next.text,'ふたつめ')
  assert.notEqual(next.id,id)
  const started = waitFor(studio,e => e.type === 'scene' && e.caption === next.text)
  studio.sendJSON(finish)
  studio.sendJSON({type:'playback',value:{id:next.id,event:'start'}})
  studio.sendJSON({type:'playback',value:{id:next.id,event:'caption',data:next.text}})
  await started
  const stopped = waitFor(studio,e => e.type === 'scene' && !e.caption && !e.level)
  studio.sendJSON({type:'silence'})
  await stopped
})
