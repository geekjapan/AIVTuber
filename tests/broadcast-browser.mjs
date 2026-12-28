import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { startStudio } from '../server/main.mjs'
import { fakeYouTube } from './live-fixture.mjs'
import { fakeObs } from './obs-fixture.mjs'
import { chibiVoices, hasChibi } from '../server/chibi.mjs'

const voice = process.argv[2] ?? (process.platform === 'darwin' ? 'kyoko' : undefined)
if (process.argv[2]) {
  assert.ok(chibiVoices.includes(voice),'Expected mio or yamato')
  assert.ok(await hasChibi(),'Run npm run voices first')
}
const dir = await mkdtemp(join(tmpdir(),'aivtuber-browser-'))
const fake = fakeYouTube(dir)
const obs = await fakeObs()
const prompts = []
const model = createServer(async (req,res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  prompts.push(JSON.parse(body).messages.at(-1).content)
  const content = prompts.length === 1 ? '初めまして、こはくです。' : '好きな色はミントグリーンだよ。'
  res.end(JSON.stringify({choices:[{message:{content}}]}))
})
model.listen(0,'127.0.0.1')
await once(model,'listening')
process.env.LOCAL_MODEL = 'test'
process.env.LOCAL_MODEL_PORT = String(model.address().port)
const studio = await startStudio(0,{...fake.options,...obs.options})
obs.url = studio.url
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']})
const errors = []
const evidence = process.env.EVIDENCE_DIR
try {
  const context = await browser.newContext({viewport:{width:1370,height:865},timezoneId:'Asia/Tokyo'})
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const get = id => page.locator('#'+id)
  const click = id => get(id).click()
  const shot = async name => {
    if (evidence) await page.screenshot({path:join(evidence,name+'.png')})
  }
  await context.route('**/*',async route => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1') return route.continue()
    if (url.origin !== 'https://accounts.google.com') {
      errors.push('Unexpected request')
      return route.abort()
    }
    const target = new URL(url.searchParams.get('redirect_uri'))
    assert.equal(target.hostname,'127.0.0.1')
    target.search = new URLSearchParams({state:url.searchParams.get('state'),code:'offline'})
    await route.fulfill({status:302,headers:{location:target.href}})
  })
  page.on('pageerror',err => errors.push(err.message))
  page.on('dialog',dialog => dialog.accept())
  page.on('websocket',socket => socket.on('framereceived',({payload}) => {
    if ([fake.token,fake.options.clientSecret,'never-return-this','chat-private'].some(secret => payload.includes(secret)))
      errors.push('Private data in UI')
    if (JSON.parse(payload).type === 'say') errors.push('Controller duplicated the OBS voice')
  }))
  await page.goto(studio.url)
  await click('open-live')
  await click('prepare')
  await click('login')
  await page.getByText('練習チャンネル',{exact:true}).waitFor()
  await page.bringToFront()
  await page.locator('#new-program summary').click()
  await page.fill('#create-program [name=title]','こはくの雑談配信')
  await page.fill('#create-program [name=description]','試験の配信枠です')
  const submit = page.locator('#create-program button')
  assert.equal(await page.inputValue('[name=privacy]'),'private')
  await submit.click()
  assert.equal(fake.events.length,0)
  await page.selectOption('[name=kids]','no')
  const localStart = await page.inputValue('[name=start]')
  await shot('schedule')
  await submit.click()
  await get('program-summary').getByText(/送信先未設定/).waitFor()
  assert.equal(fake.events[0].snippet.scheduledStartTime,new Date(localStart+':00+09:00').toISOString())
  await page.locator('#youtube-options section:last-child summary').click()
  await page.fill('#create-stream [name=title]','練習専用')
  await page.locator('#create-stream button').click()
  await click('bind')
  await get('live-info').getByText(/送信先を紐付けました/).waitFor()
  assert.equal(fake.events[0].contentDetails.boundStreamId,fake.streams[0].id)
  assert.ok(!fake.calls.some(call => call.path.endsWith('transition')))
  await shot('bound')
  await click('login')
  await get('youtube-options').waitFor({state:'hidden'})
  await click('login')
  await page.getByText('練習チャンネル',{exact:true}).waitFor()
  await page.bringToFront()
  await get('program-list').selectOption(fake.events[0].id)
  await click('choose')
  await get('program-summary').getByText(/練習|送信先 liveStreams/).waitFor()
  assert.equal(fake.events.length,1)
  await click('close-live')
  console.log('Offline consent callback, time zone, privacy, audience, creation, binding and reselect OK')
  if (voice) {
    const gestures = [],lines = [],spoken = []
    const speaker = await context.newPage()
    const viewer = await context.newPage()
    speaker.on('request',req => {
      if (req.url() === studio.url+'/api/voice') spoken.push(req.postDataJSON().voice)
    })
    speaker.on('pageerror',error => errors.push(error.message))
    viewer.on('websocket',socket => socket.on('framereceived',({payload}) => {
      const event = JSON.parse(payload)
      if (event.type !== 'scene') errors.push('Unexpected viewer message')
      if (event.gesture && event.gesture.name !== gestures.at(-1)) gestures.push(event.gesture.name)
      if (event.caption && event.caption !== lines.at(-1)) lines.push(event.caption)
    }))
    await viewer.goto(studio.url+'/stage?captions')
    await speaker.goto(studio.url+'/audio')
    await speaker.mouse.click(12,12)
    await page.bringToFront()
    await get('voice').selectOption(voice)
    await page.waitForFunction(() => !document.querySelector('#output').options[1].disabled)
    await get('output').selectOption('obs')
    await get('engine').selectOption('chat')
    fake.before = ({path,params}) => {
      if (path === 'liveStreams') fake.streams[0].status.streamStatus = obs.active ? 'active' : 'ready'
      if (path !== 'liveChat/messages') return
      const item = (id,text) => ({id,snippet:{type:'textMessageEvent',authorChannelId:'guest-'+id,
        publishedAt:new Date().toISOString(),textMessageDetails:{messageText:text}}})
      const items = !params.pageToken ? [item('0','履歴')] : params.pageToken === 'history' ?
        [item('1','初見です'),item('1','初見です'),item('2','好きな色は何？')] : []
      return Response.json({items,nextPageToken:params.pageToken ? 'done' : 'history',pollingIntervalMillis:1000})
    }
    await click('send-preview')
    await get('go-live').waitFor()
    assert.equal(fake.events[0].status.lifeCycleStatus,'testing')
    await click('go-live')
    await click('automatic')
    await viewer.locator('#stage').getByText(/初めまして/).waitFor()
    await shot('live-reply')
    await viewer.locator('#stage').getByText(/ミントグリーン/).waitFor()
    await get('phase').getByText('待機中').waitFor()
    assert.deepEqual(gestures,['greet','tilt'])
    assert.deepEqual(spoken,[voice,voice])
    assert.deepEqual(lines,['初めまして、こはくです。','好きな色はミントグリーンだよ。'])
    assert.deepEqual(prompts,['初見です','好きな色は何?'])
    await click('end-live')
    await get('live-message').getByText(/終了と OBS の停止を確認/).waitFor()
    assert.equal(obs.active,false)
    assert.equal(fake.events[0].status.lifeCycleStatus,'complete')
    await speaker.close()
    await page.waitForFunction(() => document.querySelector('#output').options[1].disabled)
    assert.equal(await get('output').inputValue(),'obs')
    console.log('Mock YouTube + authenticated OBS protocol → two unique replies, gestures,',voice,'voice, silent controller, verified shutdown OK')
  } else console.log('SKIP OBS browser voice integration outside macOS')
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
  await studio.close()
  await obs.close()
  model.closeAllConnections()
  model.close()
  await rm(dir,{recursive:true,force:true})
}
