import assert from 'node:assert/strict'
import { cp, mkdtemp, rename, rm } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { load } from 'chibi-runtime/tts'
import { hasChibi } from '../server/chibi.mjs'

assert.ok(await hasChibi(),'Run npm run voices first')
const reference = await load('chibi-tts',{base:new URL('../local/chibi/',import.meta.url)})
const args = process.platform === 'darwin' ? ['--enable-gpu','--use-angle=metal'] : ['--enable-unsafe-swiftshader']
const dir = await mkdtemp('local/voice-test-')
let app, browser
try {
  for (const part of ['dist','server','src','tools','local/chibi'])
    await cp(part,dir+'/'+part,{recursive:true,dereference:true})
  const {startStudio} = await import(pathToFileURL(dir+'/server/main.mjs'))
  app = await startStudio(0)
  browser = await chromium.launch({args})
  const context = await browser.newContext()
  const errors = [], requests = []
  context.on('request',req => {
    const url = new URL(req.url())
    if (!['blob:','data:'].includes(url.protocol) && url.origin !== app.url) errors.push(url.origin)
    if (url.pathname === '/api/voice') requests.push([req.frame().page().url(),req.postDataJSON().voice])
  })
  await context.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start
    window.starts = 0
    AudioBufferSourceNode.prototype.start = function(...args) {
      window.starts++
      return start.apply(this,args)
    }
    const prime = ConstantSourceNode.prototype.start
    window.primes = 0
    ConstantSourceNode.prototype.start = function(...args) {
      window.primes++
      return prime.apply(this,args)
    }
  })
  const [ui,stage,audio] = await Promise.all(['','/stage','/audio'].map(async path => {
    const page = await context.newPage()
    page.on('pageerror',e => errors.push(e.message))
    page.setDefaultTimeout(15000)
    await page.goto(app.url+path)
    return page
  }))
  await ui.waitForSelector('[data-avatar=kohaku] canvas')
  await audio.mouse.click(12,12)
  await ui.bringToFront()
  await ui.locator('#model').setInputFiles('examples/kohaku.inp')
  await stage.waitForSelector('[data-avatar=inp] canvas')
  const select = ui.getByRole('combobox',{name:'読み上げ音声'})
  assert.equal(await select.inputValue(),process.platform === 'darwin' ? 'kyoko' : 'browser')
  const line = 'こんにちは、こはくだよ。'
  const speaking = async () => {
    await stage.waitForFunction(() => document.querySelector('#stage p').textContent.length > 0)
    await ui.waitForFunction(() => Number(document.querySelector('.level').ariaValueNow) > 12)
  }
  const quiet = async () => {
    await stage.waitForFunction(() => !document.querySelector('#stage p').textContent)
    await ui.waitForFunction(() => !document.querySelector('#play').classList.contains('busy') &&
      Number(document.querySelector('.level').ariaValueNow) === 0)
  }
  await ui.fill('#text',line)
  for (const voice of ['mio','yamato']) {
    await select.selectOption(voice)
    const wave = ui.waitForResponse(app.url+'/api/voice')
    await ui.click('#play')
    await speaking()
    const response = await wave
    assert.equal(response.headers()['content-type'],'audio/wav')
    const bytes = await response.body()
    const expected = reference.speak(line,{voice})
    assert.equal(bytes.toString('ascii',0,4),'RIFF')
    assert.equal(bytes.readUInt32LE(24),24000)
    assert.equal(bytes.readUInt16LE(22),1)
    assert.equal(bytes.readUInt16LE(34),16)
    assert.equal(bytes.length,44+expected.audio.length*2)
    for (const [i,sample] of expected.audio.entries())
      assert.equal(bytes.readInt16LE(44+i*2),Math.round(sample*32767) || 0)
    await quiet()
    console.log(voice,'matches the local model, 24 kHz mono, frames',expected.audio.length)
  }
  await select.selectOption('install')
  await ui.waitForFunction(() => document.querySelector('#voice').value === 'yamato')
  assert.deepEqual(await select.locator('option').evaluateAll(items => items.map(o => o.value)),
    [process.platform === 'darwin' ? 'kyoko' : 'browser','mio','yamato','install'])
  await ui.click('#open-live')
  await ui.waitForFunction(() => !document.querySelector('#output').options[1].disabled)
  await ui.selectOption('#output','obs')
  await ui.selectOption('#engine','sample')
  for (const voice of ['mio','yamato']) {
    await select.selectOption(voice)
    await ui.fill('#practice-text','ありがとう')
    await ui.click('#practice button')
    await speaking()
    if (voice === 'mio') await ui.click('#silence')
    await quiet()
  }
  assert.deepEqual(requests,[[ui.url(),'mio'],[ui.url(),'yamato'],[audio.url(),'mio'],[audio.url(),'yamato']])
  assert.deepEqual(await Promise.all([ui,audio,stage].map(p => p.evaluate(() => window.starts))),[2,2,0])
  assert.deepEqual(await Promise.all([ui,audio,stage].map(p => p.evaluate(() => window.primes))),[0,2,0])
  const words = dir+'/local/chibi/chibi-yomi/words.tsv'
  await rename(words,words+'.held')
  const failed = audio.waitForResponse(app.url+'/api/voice')
  await ui.click('#play')
  assert.equal((await failed).status(),503)
  await ui.waitForFunction(() => document.querySelector('#voice option:checked').disabled &&
    document.querySelector('#output').options[1].disabled)
  const say = () => fetch(app.url+'/api/say',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text:line})})
  assert.equal((await say()).status,503)
  await rename(words+'.held',words)
  await select.selectOption('install')
  await ui.waitForFunction(() => !document.querySelector('#output').options[1].disabled)
  assert.equal(await select.inputValue(),'yamato')
  assert.equal((await say()).status,202)
  await speaking()
  await quiet()
  assert.deepEqual(requests.slice(4),[[audio.url(),'yamato'],[audio.url(),'yamato']])
  assert.deepEqual(errors,[])
  console.log('Voice switch, dedicated OBS audio, quiet stage, captions, level, mute and cache recovery OK')
} finally {
  await browser?.close()
  await app?.close()
  await rm(dir,{recursive:true,force:true})
}
