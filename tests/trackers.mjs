import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { realpathSync, statSync } from 'node:fs'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { WebSocket } from 'ws'
import { startStudio } from '../server/main.mjs'

assert.ok(process.argv[2]?.endsWith('.y4m'),'npm run test:trackers -- local/face.y4m')
const clip = realpathSync(process.argv[2])
assert.ok(statSync(clip).isFile())
const server = await startStudio(0)
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+clip]})
try {
  const studio = await browser.newPage()
  await studio.goto(server.url)
  await studio.waitForSelector('#stage[data-avatar=kohaku]')
  const watch = new WebSocket(server.url.replace('http:','ws:')+'/watch',{origin:server.url})
  const frames = {camera:0,osf:0}
  watch.on('message',wire => {
    const {source,pose} = JSON.parse(wire)
    if (pose && Object.values(pose).every(Number.isFinite)) frames[source]++
  })
  await once(watch,'open')
  await studio.selectOption('#source','camera')
  await studio.getByText('検出中',{exact:true}).waitFor({timeout:30000})
  await studio.selectOption('#source','osf')
  await studio.getByText('入力待ち',{exact:true}).waitFor({timeout:10000})
  await promisify(execFile)(process.execPath,[process.env.npm_execpath,'run','osf','--','-c',clip],{timeout:120000})
  assert.ok(frames.camera && frames.osf,'Both trackers must detect the face')
  console.log('Pose updates received by /watch',frames)
} finally {
  await browser.close()
  await server.close()
}
