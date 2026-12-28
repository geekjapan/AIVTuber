import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { parseEvent, stringifyEvent } from '@proj-airi/server-sdk'
import { ask, forwardSpeech } from '../server/voice.mjs'
import { convertedPcm } from '../src/devices.js'

test('VCClient frames use a 24 byte header, finite PCM and the declared sample count', () => {
  const frame = new ArrayBuffer(40)
  new DataView(frame).setUint32(4,4,true)
  new Float32Array(frame,24).set([.25,-2,3,NaN])
  assert.deepEqual([...convertedPcm(frame)],[.25,-1,1,0])
  assert.throws(() => convertedPcm(frame.slice(0,-4)))
  assert.throws(() => convertedPcm(frame.slice(0,2)))
})

test('speech forwarding requires 202 and the local chat request only returns the assistant text', async t => {
  process.env.AITUBER_RECEIVER = 'room A'
  process.env.AITUBER_KEY = crypto.randomUUID()
  process.env.LOCAL_MODEL = 'test-model'
  delete process.env.LOCAL_MODEL_PORT
  let status = 202
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    assert.equal(opts.redirect,'error')
    const data = JSON.parse(opts.body)
    if (url instanceof URL) {
      assert.equal(url.href,'http://127.0.0.1:3000/api/v1/speak?receiverId=room+A')
      assert.ok(opts.headers.Authorization === 'Bearer '+process.env.AITUBER_KEY)
      assert.deepEqual(data,{text:'おはよう'})
      return new Response(null,{status})
    }
    assert.equal(url,'http://127.0.0.1:11434/v1/chat/completions')
    assert.equal(data.model,'test-model')
    assert.equal(data.messages.at(-1).content,'テスト')
    return Response.json({choices:[{message:{content:' 返事です。 '}}]})
  })
  await forwardSpeech('おはよう')
  status = 200
  await assert.rejects(forwardSpeech('おはよう'),/not queued/)
  assert.equal(await ask('テスト','/api/chat'),'返事です。')
})

test('the AIRI SDK sends a turn and only accepts its matching completion', {timeout:6000}, async t => {
  delete process.env.AIRI_TOKEN
  process.env.AIRI = '1'
  const server = new WebSocketServer({host:'127.0.0.1',port:6121,path:'/ws'})
  await once(server,'listening')
  t.after(() => {
    for (const client of server.clients) client.terminate()
    server.close()
  })
  server.on('connection',client => client.on('message',wire => {
    const input = parseEvent(wire.toString())
    if (input.type === 'extension:module:announce') {
      client.send(stringifyEvent({...input,type:'extension:module:announced'}))
    }
    if (input.type === 'input:text') {
      assert.equal(input.data.text,'こんにちは')
      for (const requestId of ['unrelated',input.data.requestId]) {
        const data = {message:{content:requestId === 'unrelated' ? '他の会話' : 'こんにちは！'},
          'gen-ai:chat':{input:{data:{requestId}}}}
        client.send(stringifyEvent({...input,type:'output:gen-ai:chat:complete',data}))
      }
    }
  }))
  assert.equal(await ask('こんにちは','/api/airi'),'こんにちは！')
})
