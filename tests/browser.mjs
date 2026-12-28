import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startStudio } from '../server/main.mjs'

assert.ok(existsSync('dist/index.html'),'Run npm run build first')
const server = await startStudio(0)
const scratch = await mkdtemp(join(tmpdir(),'aivtuber-stage-'))
const browsers = []
const errors = []
const args = ['--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']

let params, audioBlocks = 0, vcMode = 'running'

async function simulateDevices(studio) {
  await studio.addInitScript(() => {
    const devices = navigator.mediaDevices
    const capture = devices.getUserMedia.bind(devices)
    devices.getUserMedia = async options => {
      const stream = await capture(options)
      if (options.audio) window.micTrack = stream.getAudioTracks()[0]
      return stream
    }
  })
  await studio.routeWebSocket(/^ws:\/\/127\.0\.0\.1:8001\/?$/,socket => socket.onMessage(raw => {
    const {messageType,data} = JSON.parse(raw)
    if (messageType === 'AuthenticationTokenRequest')
      socket.send(JSON.stringify({messageType:'AuthenticationTokenResponse',data:{authenticationToken:crypto.randomUUID()}}))
    if (messageType === 'AuthenticationRequest')
      socket.send(JSON.stringify({messageType:'AuthenticationResponse',data:{authenticated:true}}))
    if (messageType === 'InjectParameterDataRequest') params = data.parameterValues
  }))
  await studio.routeWebSocket('ws://127.0.0.1:18888/ws/audio',socket => socket.onMessage(async data => {
    if (typeof data === 'string') {
      if (vcMode === 'disconnect') await studio.evaluate(() => {
        window.micTrack.stop()
        window.micTrack.dispatchEvent(new Event('ended'))
      })
      const state = vcMode === 'stopped' ? 'stopped' : 'running'
      const route = {input:'ws',output:vcMode === 'device' ? 'device' : 'ws'}
      return socket.send(JSON.stringify({...JSON.parse(data),type:'ready',state,route}))
    }
    const header = Buffer.alloc(24)
    header.writeUInt32LE(data.length/4,4)
    socket.send(Buffer.concat([header,data]))
    audioBlocks++
  }))
}

async function open(path,width,height) {
  const browser = await chromium.launch({args})
  browsers.push(browser)
  const page = await browser.newPage({viewport:{width,height}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',err => errors.push(err.message))
  page.on('requestfailed',req => errors.push([req.url().split('/')[2],req.failure().errorText]))
  page.on('request',req => {
    const {protocol,origin} = new URL(req.url())
    if (protocol !== 'data:' && origin !== server.url) errors.push('Unexpected request to '+origin)
  })
  page.on('response',res => { if (res.status() >= 400) errors.push(res.status()) })
  page.on('console',msg => {
    if (msg.type() === 'error' && !msg.text().includes('INFO: Created TensorFlow Lite')) errors.push(msg.text().slice(0,160))
  })
  if (path === '/') await simulateDevices(page)
  if (path === '/stage') await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) { super(...args); window.viewer = this }
    }
  })
  await page.goto(server.url+path)
  return page
}

async function checkPixels(page) {
  const image = await page.screenshot({omitBackground:true})
  const [corner,solid] = await page.evaluate(async data => {
    const bitmap = new Image()
    bitmap.src = 'data:image/png;base64,'+data
    await bitmap.decode()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap,0,0,64,64)
    const alpha = ctx.getImageData(0,0,64,64).data.filter((_,i) => i%4 === 3)
    return [alpha[0],alpha.filter(n => n > 200).length]
  },image.toString('base64'))
  assert.equal(corner,0,'OBS background is not transparent')
  assert.ok(solid > 100,'The avatar is missing')
}

try {
  const studio = await open('/',1300,850)
  const obs = await open('/stage',960,540)
  const rendered = name => Promise.all([studio,obs].map(p => p.waitForSelector('#stage[data-avatar="'+name+'"] canvas',{timeout:60000})))
  await rendered('kohaku')
  await checkPixels(obs)
  await studio.getByText('透過出力 1 件').waitFor()
  await studio.getByRole('button',{name:'ウインク'}).click()
  await studio.locator('[value="wink"][aria-pressed="true"]').waitFor()
  await studio.locator('#zoom').press('ArrowRight')
  await obs.waitForFunction(() => document.querySelector('.viewport').style.getPropertyValue('--zoom') === '1.05')
  await studio.setViewportSize({width:390,height:844})
  assert.ok(await studio.evaluate(() => document.body.scrollWidth <= innerWidth))
  await studio.setViewportSize({width:1300,height:850})
  console.log('Two independent Chromium processes, alpha, framing, controls and mobile layout OK')

  if (process.platform === 'darwin') {
    const line = '今日は読み上げと字幕のテストをしています。'
    await studio.locator('#text').fill(line.repeat(3))
    await studio.locator('#play').click()
    await studio.waitForFunction(() => Number(document.querySelector('.level').ariaValueNow)>1)
    const caption = await obs.locator('#stage p').textContent()
    assert.ok(caption.startsWith(line) && caption.length <= 30)
    await studio.locator('#text').fill('')
    await studio.locator('#play').click()
    await obs.waitForFunction(() => !document.querySelector('#stage p').textContent)
    console.log('macOS Japanese speech → level + bounded captions → stop OK')
  } else console.log('SKIP macOS speech on this platform')

  if (existsSync('upstream/mesh-avatar-studio/vendor/mediapipe/face_landmarker.task')) {
    await studio.selectOption('#source','camera')
    await studio.waitForFunction(() => !document.querySelector('#source').disabled &&
      document.querySelector('#tracking-status').textContent === '入力待ち')
    await studio.selectOption('#source','idle')
    await studio.waitForFunction(() => document.querySelector('#tracking-status').textContent === '自動')
    console.log('MediaPipe initialized with a synthetic camera, no physical device used')
  } else console.log('SKIP MediaPipe initialization – run npm run camera to install the model')

  await studio.locator('#settings').click()
  assert.ok((await studio.locator('#vc-command').inputValue()).endsWith('--allow-origin '+server.url))
  await studio.locator('#vts').click()
  await studio.locator('#vts[aria-checked=true]').waitFor()
  await studio.locator('#vc').click()
  await studio.locator('#close').click()
  for (vcMode of ['stopped','device','disconnect']) {
    await studio.locator('#mic').click()
    await studio.waitForFunction(() => !document.querySelector('#mic').disabled)
    assert.equal(await studio.locator('#mic').getAttribute('aria-checked'),'false')
    assert.equal(await studio.evaluate(() => window.micTrack.readyState),'ended')
  }
  assert.equal(audioBlocks,0)
  vcMode = 'running'
  await studio.locator('#mic').click()
  await studio.locator('#mic[aria-checked=true]').waitFor()
  await studio.waitForFunction(() => Number(document.querySelector('.level').ariaValueNow)>1)
  assert.ok(audioBlocks>0)
  assert.equal(params.find(p => p.id === 'EyeOpenLeft').value,0)
  await studio.locator('#mic').click()
  await studio.locator('#settings').click()
  await studio.locator('#vts').click()
  await studio.locator('#vts[aria-checked=false]').waitFor()
  console.log('VTube Studio and VCClient protocol simulations with a synthetic microphone OK')

  const saved = join(scratch,'kohaku.iki')
  const download = studio.waitForEvent('download')
  await studio.locator('#save').click()
  await (await download).saveAs(saved)
  await studio.locator('#close').click()
  let attempts = 0
  await obs.route('**/avatar/*',route => ++attempts <= 3 ?
    route.fulfill({status:200,body:'{'}) : route.continue(),{times:4})
  for (const path of [saved,...process.argv.slice(2)]) {
    const format = path.split('.').at(-1).toLowerCase()
    const failed = path === saved && obs.waitForEvent('console',{predicate:msg =>
      msg.type() === 'error' && msg.text().startsWith('invalid JSON')})
    await studio.locator('#model').setInputFiles(path)
    if (failed) {
      assert.equal((await failed).text().slice(0,160),errors.pop())
      assert.equal(attempts,2)
      assert.equal(await obs.locator('#stage').getAttribute('data-avatar'),'kohaku')
      await obs.evaluate(() => window.viewer.close())
    }
    await rendered(format)
    await checkPixels(obs)
    if (path === saved) {
      assert.equal(attempts,4)
      console.log('Viewer retained the old avatar, reconnected and retried a transient load failure OK')
      await obs.reload()
      await rendered(format)
      await checkPixels(obs)
      await studio.locator('#model').setInputFiles({name:'invalid.vrm',mimeType:'model/gltf-binary',buffer:Buffer.alloc(50)})
      await studio.getByText(/読込失敗/).waitFor()
      assert.equal(await obs.locator('#stage').getAttribute('data-avatar'),'iki')
    }
    console.log('Rendered on both sides:',format)
    await studio.locator('#reset').click()
    await rendered('kohaku')
  }
  await obs.goto(server.url+'/stage?captions')
  await obs.waitForSelector('html.connected')
  assert.equal(await obs.locator('canvas').count(),0)
  assert.deepEqual(errors,[])
} catch (error) {
  for (const browser of browsers) {
    const page = browser.contexts()[0]?.pages()[0]
    if (page && !page.isClosed()) console.error(await page.locator('#notice').textContent({timeout:1000}).catch(() => ''))
  }
  console.error(errors)
  throw error
} finally {
  await Promise.all(browsers.map(browser => browser.close()))
  await server.close()
  await rm(scratch,{recursive:true,force:true})
}
