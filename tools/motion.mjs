import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { accessSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { WebSocket } from 'ws'
import { samplePose } from '../src/pose.js'

const [, , path, duration = '3'] = process.argv
if (!path?.endsWith('.motion3.json') || !/^([1-9]|[12][0-9]|30)$/.test(duration))
  throw new Error('npm run motion -- local/take.motion3.json [1-30 seconds]')
accessSync('upstream/live2d-add-motion-sample-web-ui/tools/gen_motions.py')
const origin = 'http://127.0.0.1:' + (process.env.PORT || 4173)
const ws = new WebSocket(origin.replace('http:','ws:')+'/watch',{origin})
const frames = []
let scene
ws.on('message',data => { scene = JSON.parse(data.toString()) })
try {
  await once(ws,'message',{signal:AbortSignal.timeout(5000)})
  const start = performance.now()
  for (let i=0; i<=Number(duration)*30; i++) {
    await delay(Math.max(0,start + i*1000/30 - performance.now()))
    if (ws.readyState !== WebSocket.OPEN) throw new Error('Studio disconnected')
    frames.push(samplePose(scene,Date.now()/1000))
  }
} finally {
  ws.close()
}

const json = execFileSync('python3',['-B','tools/motion.py'],{input:JSON.stringify(frames),maxBuffer:4*1024*1024})
mkdirSync(dirname(path),{recursive:true})
writeFileSync(path,json,{flag:'wx'})
console.log(path, frames.length, 'frames')
