import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'

export async function fakeObs() {
  const server = new WebSocketServer({host:'127.0.0.1',port:0})
  await once(server,'listening')
  const password = randomUUID()
  const hash = value => createHash('sha256').update(value).digest('base64')
  const fake = {
    options:{obsPassword:password,obsPort:server.address().port},url:'http://127.0.0.1:4173',
    active:false,muted:false,profile:'AIVTuber',calls:[],
    async close() {
      for (const peer of server.clients) peer.terminate()
      await new Promise(resolve => server.close(resolve))
    },
    event(eventType,eventData,mask) {
      for (const peer of server.clients) if (peer.mask & mask)
        peer.send(JSON.stringify({op:5,d:{eventType,eventData}}))
    },
    output(active) {
      fake.active = active
      fake.event('StreamStateChanged',{outputActive:active,
        outputState:active ? 'OBS_WEBSOCKET_OUTPUT_STARTED' : 'OBS_WEBSOCKET_OUTPUT_STOPPED'},64)
    }
  }
  function response(name,input) {
    switch (name) {
      case 'GetProfileList': return {currentProfileName:fake.profile}
      case 'GetSceneCollectionList': return {currentSceneCollectionName:'AIVTuber'}
      case 'GetCurrentProgramScene': return {sceneName:'AIVTuber'}
      case 'GetStreamStatus': return {outputActive:fake.active,outputReconnecting:false}
      case 'GetSourceActive': return {videoActive:true}
      case 'GetInputSettings': {
        const voice = input.inputName === 'AIVTuber voice'
        return {inputKind:'browser_source',inputSettings:{url:fake.url+(voice ? '/audio' : '/stage'),reroute_audio:voice}}
      }
      case 'GetInputMute': return {inputMuted:fake.muted}
      case 'GetInputAudioTracks': return {inputAudioTracks:{1:true}}
      case 'GetInputVolume': return {inputVolumeMul:1}
      case 'StartStream': fake.output(true); return {}
      case 'StopStream': fake.output(false); return {}
      default: throw new Error('Unexpected OBS request '+name)
    }
  }
  server.on('connection',peer => {
    const authentication = {salt:randomUUID(),challenge:randomUUID()}
    const send = (op,d) => peer.send(JSON.stringify({op,d}))
    send(0,{rpcVersion:1,authentication})
    peer.on('message',async raw => {
      const {op,d} = JSON.parse(raw)
      if (op === 1) {
        if (d.authentication !== hash(hash(password+authentication.salt)+authentication.challenge)) return peer.close(4009)
        peer.mask = d.eventSubscriptions
        return send(2,{negotiatedRpcVersion:1})
      }
      const {requestId,requestType,requestData} = d
      fake.calls.push(requestType)
      const result = requestType !== fake.fail
      const responseData = result ? response(requestType,requestData) : undefined
      if (fake.response && !(await fake.response(requestType))) return
      send(7,{requestId,requestType,requestStatus:{result},responseData})
    })
  })
  return fake
}
