import { facePose, clamp } from './pose.js'

export async function camera(publish,disconnected) {
  const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision')
  const files = await FilesetResolver.forVisionTasks('/vision')
  const tracker = await FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:'/vision/face.task'}, runningMode:'VIDEO',
    outputFaceBlendshapes:true, outputFacialTransformationMatrixes:true, numFaces:1
  })
  const video = document.createElement('video')
  let timer
  function stop() {
    clearInterval(timer)
    video.srcObject?.getTracks().forEach(track => track.stop())
    video.srcObject = null
    tracker.close()
  }
  try {
    video.muted = true
    video.playsInline = true
    video.srcObject = await navigator.mediaDevices.getUserMedia({video:{width:640,height:480},audio:false})
    await video.play()
    video.srcObject.getVideoTracks()[0].onended = disconnected
    let last = -1
    timer = setInterval(() => {
      if (video.currentTime === last || video.readyState < 2) return
      last = video.currentTime
      try {
        const detected = facePose(tracker.detectForVideo(video,performance.now()))
        if (detected) publish(detected)
      } catch { disconnected() }
    }, 50)
    return stop
  } catch (error) {
    stop()
    throw error
  }
}

export function connectVts(getFrame, state) {
  const ws = new WebSocket('ws://127.0.0.1:8001')
  const identity = {pluginName:'AIVTuber Studio',pluginDeveloper:'geekjapan'}
  let timer
  const send = (messageType,data) => ws.send(JSON.stringify({apiName:'VTubeStudioPublicAPI',
    apiVersion:'1.0',requestID:crypto.randomUUID(),messageType,data}))
  const timeout = setTimeout(() => ws.close(),60000)
  ws.onopen = () => send('AuthenticationTokenRequest',identity)
  ws.onmessage = event => {
    try {
      const {messageType,data} = JSON.parse(event.data)
      if (messageType === 'AuthenticationTokenResponse' && data.authenticationToken)
        send('AuthenticationRequest',{...identity,authenticationToken:data.authenticationToken})
      if (messageType === 'APIError') ws.close()
      if (messageType !== 'AuthenticationResponse') return
      if (!data.authenticated) return ws.close()
      clearTimeout(timeout)
      state(true)
      timer = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 16384) return
        const p = getFrame()
        const params = {FaceAngleX:p.yaw,FaceAngleY:p.pitch,FaceAngleZ:p.roll,
          EyeOpenLeft:p.left,EyeOpenRight:p.right,MouthOpen:p.mouth}
        send('InjectParameterDataRequest',{faceFound:true,mode:'set',
          parameterValues:Object.entries(params).map(([id,value]) => ({id,value}))})
      },50)
    } catch { ws.close() }
  }
  ws.onclose = () => {
    clearInterval(timer)
    clearTimeout(timeout)
    state(false)
  }
  return () => ws.close()
}

export function convertedPcm(buffer) {
  if (buffer.byteLength < 28 || buffer.byteLength % 4 ||
      new DataView(buffer).getUint32(4,true)*4 !== buffer.byteLength-24) throw new Error('VCClient の音声形式が不正です。')
  const input = new Float32Array(buffer,24)
  for (let i = 0; i < input.length; i++) input[i] = Number.isFinite(input[i]) ? clamp(input[i],-1,1) : 0
  return input
}

async function converter(context, source, analyser, disconnected, signal) {
  await context.audioWorklet.addModule(new URL('./mic-worklet.js',import.meta.url))
  signal.throwIfAborted()
  const worklet = new AudioWorkletNode(context,'mic-input',{numberOfOutputs:0})
  const ws = new WebSocket('ws://127.0.0.1:18888/ws/audio')
  ws.binaryType = 'arraybuffer'
  const rate = context.sampleRate
  let next = 0
  const out = context.createGain()
  out.connect(analyser)
  out.connect(context.destination)
  function stop() {
    ws.onclose = null
    ws.onmessage = null
    ws.close()
    worklet.port.close()
    out.disconnect()
  }
  signal.onabort = () => ws.close()
  try {
    await new Promise((resolve,reject) => {
      const timer = setTimeout(() => ws.close(),8000)
      ws.onclose = () => {
        clearTimeout(timer)
        reject(new Error('VCClient の ws 入出力と接続先を確認してください。'))
      }
      ws.onopen = () => ws.send(JSON.stringify({type:'hello', sample_rate:rate, channels:1, format:'f32',
        out_sample_rate:rate, out_format:'f32'}))
      ws.onmessage = ({data}) => {
        try {
          const hello = JSON.parse(data)
          if (signal.aborted || hello.type !== 'ready' || hello.out_format !== 'f32' || hello.out_sample_rate !== rate) return ws.close()
          clearTimeout(timer)
          if (hello.route?.input !== 'ws' || hello.route?.output !== 'ws' || hello.state !== 'running')
            return reject(new Error('VCClient の入出力を ws に設定し、音声変換を開始してください。'))
          source.connect(worklet)
          ws.onclose = disconnected
          worklet.port.onmessage = ({data}) => {
            if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < rate) ws.send(data)
          }
          ws.onmessage = ({data}) => {
            if (typeof data === 'string') return
            try {
              const samples = convertedPcm(data)
              const clip = context.createBuffer(1,samples.length,rate)
              clip.copyToChannel(samples,0)
              const sound = context.createBufferSource()
              sound.buffer = clip
              sound.connect(out)
              next = Math.max(next,context.currentTime+.025)
              sound.start(next)
              next += clip.duration
            } catch { ws.close() }
          }
          resolve()
        } catch { ws.close() }
      }
    })
    signal.onabort = stop
  } catch (error) {
    stop()
    throw error
  }
}

export function audioBus(level) {
  let context, analyser, meter, mic, playing, previous
  async function enable() {
    if (!context) {
      context = new AudioContext()
      analyser = context.createAnalyser()
      analyser.fftSize = 1024
      const data = new Float32Array(analyser.fftSize)
      meter = setInterval(() => {
        analyser.getFloatTimeDomainData(data)
        const rms = Math.sqrt(data.reduce((sum,n) => sum+n*n,0)/data.length)
        const amount = Math.round(clamp((rms-.008)*6)*100)/100
        if (amount || previous) level(amount)
        previous = amount
      },40)
    }
    await context.resume()
  }
  function endMic() {
    mic?.abort()
    mic = null
  }
  async function playSource(source,onStart) {
    source.connect(context.destination)
    playing = source
    await new Promise(resolve => {
      source.onended = resolve
      source.start()
      onStart()
    })
    source.disconnect()
    if (playing === source) playing = null
  }
  return {
    enable, endMic, micActive:() => Boolean(mic),
    async beginMic(convert,disconnected) {
      mic = new AbortController()
      const {signal} = mic
      try {
        await enable()
        signal.throwIfAborted()
        const stream = await navigator.mediaDevices.getUserMedia({audio:true,video:false})
        const stop = () => stream.getTracks().forEach(track => track.stop())
        if (signal.aborted) stop()
        signal.throwIfAborted()
        signal.addEventListener('abort',stop,{once:true})
        const source = context.createMediaStreamSource(stream)
        signal.addEventListener('abort',() => source.disconnect(),{once:true})
        stream.getAudioTracks()[0].onended = disconnected
        if (convert) await converter(context,source,analyser,disconnected,signal)
        else source.connect(analyser)
      } catch (error) {
        if (mic?.signal === signal) endMic()
        throw error
      }
    },
    prepareObs() {
      // CEF drops the start of speech after 2 s of silence (chromiumembedded/cef#3319).
      const source = context.createConstantSource()
      const t = context.currentTime
      source.offset.setValueAtTime(0,t).linearRampToValueAtTime(.0004,t+.016)
        .setValueAtTime(.0004,t+.126).linearRampToValueAtTime(0,t+.15)
      return playSource(source,() => source.stop(t+.15))
    },
    async play(bytes,signal,onStart,expires) {
      const buffer = await context.decodeAudioData(bytes)
      signal.throwIfAborted()
      if (Date.now() >= expires) throw new Error('コメントの待ち時間を超えました。')
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(analyser)
      return playSource(source,() => onStart?.(buffer.duration))
    },
    stop() { playing?.stop() },
    close() {
      endMic()
      playing?.stop()
      clearInterval(meter)
      context?.close()
    }
  }
}
