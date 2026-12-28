import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { startStudio } from '../server/main.mjs'

const server = await startStudio(0)
const args = process.platform === 'darwin' ? ['--enable-gpu','--use-angle=metal'] : ['--enable-unsafe-swiftshader']
const browser = await chromium.launch({args})
const errors = []
const rest = {yaw:0,pitch:0,roll:0,left:1,right:1,mouth:0}
const studio = await browser.newPage()
const output = await browser.newPage({viewport:{width:400,height:480}})

async function visit(page,path) {
  page.setDefaultTimeout(15000)
  page.on('pageerror',error => errors.push(error.message))
  page.on('request',req => {
    const url = new URL(req.url())
    if (url.protocol !== 'data:' && url.origin !== server.url) errors.push(url.origin)
  })
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        window.socket = this
        this.addEventListener('message',event => {
          const data = JSON.parse(event.data)
          if (data.type === 'scene') window.scene = data
        })
      }
    }
  })
  await page.goto(server.url+path)
  await page.waitForSelector('[data-avatar=kohaku] canvas')
}

async function measure({level = 0,...change},reset = false,page = output) {
  const pose = {...rest,...change}
  await studio.evaluate(({pose,level}) => {
    clearInterval(window.hold)
    const send = () => {
      window.socket.send(JSON.stringify({type:'pose',value:pose}))
      window.socket.send(JSON.stringify({type:'level',value:level}))
    }
    send()
    window.hold = setInterval(send,250)
  },{pose,level})
  await page.waitForFunction(({pose,level}) => window.scene?.level === level &&
    Object.keys(pose).every(key => window.scene.pose?.[key] === pose[key]),{pose,level})
  return page.evaluate(reset => new Promise(resolve => requestAnimationFrame(() => {
    const canvas = document.querySelector('#stage canvas')
    const gl = canvas.getContext('webgl2')
    const {width,height} = canvas
    const pixels = new Uint8Array(width*height*4)
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    if (reset) window.rest = pixels
    let changed = 0, solid = 0, left = width, right = -1, top = height, bottom = -1
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i+3] > 200) solid++
      if (Math.abs(pixels[i+1]-window.rest[i+1]) < 20) continue
      const x = i/4%width, y = height-1-Math.floor(i/4/width)
      left = Math.min(left,x)
      right = Math.max(right,x)
      top = Math.min(top,y)
      bottom = Math.max(bottom,y)
      changed++
    }
    resolve({changed,solid,left,right,top,bottom,corner:Array.from(pixels.subarray(0,4))})
  })),reset)
}

async function upload(name,buffer) {
  await studio.locator('#model').setInputFiles({name,mimeType:'application/octet-stream',buffer})
  await studio.waitForFunction(() => !document.querySelector('#import').disabled)
}

try {
  await visit(studio,'/')
  await visit(output,'/stage')
  await studio.evaluate(() => window.socket.send(JSON.stringify({type:'source',value:'camera'})))
  let open
  for (const format of ['inx','inp']) {
    const file = 'examples/kohaku.'+format
    await studio.locator('#model').setInputFiles(file)
    for (const page of [studio,output]) await page.waitForSelector('[data-avatar='+format+'] canvas')
    assert.ok((await measure({},true,studio)).solid > 40000)
    assert.ok((await measure({mouth:1},false,studio)).changed > 200)
    assert.ok((await measure({left:0,right:0},false,studio)).changed > 1000)
    const base = await measure({},true)
    assert.deepEqual(base.corner,[0,0,0,0])
    assert.ok(base.solid > 110000 && base.solid < 140000)
    const half = await measure({mouth:.5})
    open = await measure({mouth:1})
    assert.ok(half.changed > 150 && open.changed > half.changed && open.top > 260 && open.bottom < 315)
    assert.deepEqual(await measure({level:.5}),half)
    assert.deepEqual(await measure({level:1}),open)
    assert.equal((await measure({})).changed,0)
    const left = await measure({left:0})
    const right = await measure({right:0})
    const blink = await measure({left:0,right:0})
    assert.ok(left.left > 200 && right.right < 200 && left.changed > 1000 && right.changed > 1000)
    assert.equal(blink.changed,left.changed+right.changed)
    for (const axis of ['yaw','pitch','roll']) {
      for (const angle of [-16,16]) {
        const moved = await measure({[axis]:angle})
        assert.ok(moved.changed > 5000 && moved.solid > 100000,axis+' '+angle)
      }
    }
    assert.equal((await measure({})).changed,0)
    const bytes = await readFile(file)
    await upload('broken.'+format,bytes.subarray(0,-100))
    await studio.getByText(/読込失敗.*INX/).waitFor()
    const texture = 12+bytes.readUInt32BE(8)+12+5
    if (format === 'inx') bytes.writeUInt32BE(1000000,texture+16)
    else bytes.writeUInt16LE(65535,texture+12)
    await upload('oversize.'+format,bytes)
    await studio.getByText(/テクスチャが大きすぎます/).waitFor()
    assert.equal(await studio.locator('#name').textContent(),'kohaku.'+format)
    assert.deepEqual(await measure({mouth:1}),open)
    console.log(format,'mouth, voice level, separate eyelids, blink, head axes, rest, transparency and failed replacement OK')
  }
  await output.reload()
  await output.waitForSelector('[data-avatar=inp] canvas')
  assert.ok((await measure({},true)).solid > 110000)
  const canvas = await output.locator('#stage canvas').elementHandle()
  await canvas.evaluate(c => c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await canvas.waitForElementState('hidden',{timeout:10000})
  await output.waitForSelector('[data-avatar=inp] canvas')
  assert.deepEqual(await measure({mouth:1}),open)
  assert.equal((await measure({})).changed,0)
  console.log('Viewer reload and WebGL recovery OK')

  const bytes = await readFile('examples/kohaku.inx')
  const end = 12+bytes.readUInt32BE(8)
  const model = JSON.parse(bytes.toString('utf8',12,end))
  const texture = end+12
  for (const pixel of [[160],[160,128]]) {
    const gray = Buffer.alloc(5+18+4*pixel.length)
    gray.writeUInt32BE(gray.length-5)
    gray[4] = 1
    gray[5+2] = 3
    gray.writeUInt16LE(2,5+12)
    gray.writeUInt16LE(2,5+14)
    gray[5+16] = 8*pixel.length
    gray.fill(Buffer.from(pixel),5+18)
    await upload('gray.inx',Buffer.concat([bytes.subarray(0,texture),gray,bytes.subarray(texture+5+bytes.readUInt32BE(texture))]))
    await output.waitForSelector('[data-avatar=inx] canvas')
    assert.deepEqual((await measure({},true)).corner,[160,160,160,pixel[1] ?? 255])
    await studio.locator('#reset').click()
    await output.waitForSelector('[data-avatar=kohaku] canvas')
  }
  function modified() {
    const json = Buffer.from(JSON.stringify(model))
    bytes.writeUInt32BE(json.length,8)
    return Buffer.concat([bytes.subarray(0,12),json,bytes.subarray(end)])
  }
  model.nodes.transform.trans = [2000,-800,0]
  model.nodes.transform.scale = [.5,.5]
  await upload('offset.inx',modified())
  await output.waitForSelector('[data-avatar=inx] canvas')
  assert.ok((await measure({},true)).solid > 110000,'transformed model should fit the stage')
  assert.deepEqual(await measure({mouth:1}),open)
  console.log('Grayscale TGA and transformed model framing OK')
  await studio.locator('#reset').click()
  await output.waitForSelector('[data-avatar=kohaku] canvas')
  model.param = []
  await upload('static.inx',modified())
  await studio.getByText(/表示のみ/).waitFor()
  await output.waitForSelector('[data-avatar=inx] canvas')
  assert.ok((await measure({},true)).solid > 110000)
  assert.equal((await measure({mouth:1,left:0,yaw:20})).changed,0)
  await studio.locator('#reset').click()
  for (const page of [studio,output]) await page.waitForSelector('[data-avatar=kohaku] canvas')
  assert.deepEqual(errors,[])
  console.log('Static model notice and return to Iki OK')
} finally {
  await browser.close()
  await server.close()
}
