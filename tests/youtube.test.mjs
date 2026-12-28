import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash,randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { googleAuth } from '../server/google-auth.mjs'
import { youtube } from '../server/youtube.mjs'
import { fakeYouTube, schedule } from './live-fixture.mjs'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'aivtuber-youtube-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const fake = fakeYouTube(dir)
  const client = () => youtube({token:() => fake.token},fake.options)
  const api = client()
  await api.connect()
  return {fake,api,client,dir}
}

test('broadcast transition checks the output after a pending token refresh and before sending', async t => {
  const {fake} = await fixture(t)
  const token = Promise.withResolvers()
  const api = youtube({token:() => token.promise},fake.options)
  let available = true
  const transition = api.transition('id','live',() => {
    if (!available) throw new Error('Output unavailable')
  })
  available = false
  token.resolve(fake.token)
  await assert.rejects(transition,/Output unavailable/)
  assert.ok(!fake.calls.some(c => c.path.endsWith('/transition')))
})

test('OAuth uses an ephemeral loopback, validates state and PKCE, and refreshes only once', async t => {
  const fake = fakeYouTube()
  const auth = googleAuth(fake.options)
  t.after(auth.disconnect)
  const {url,completed} = await auth.begin()
  const consent = new URL(url)
  const params = consent.searchParams
  assert.equal(consent.origin,'https://accounts.google.com')
  assert.equal(params.get('scope'),'https://www.googleapis.com/auth/youtube.force-ssl')
  assert.equal(params.get('code_challenge_method'),'S256')
  assert.ok(!url.includes(fake.options.clientSecret))
  const callback = new URL(params.get('redirect_uri'))
  assert.equal(callback.hostname,'127.0.0.1')
  assert.ok(callback.port)
  callback.search = new URLSearchParams({code:randomUUID(),state:'wrong'})
  assert.equal((await fetch(callback)).status,400)
  let calls = 0
  fake.onToken = body => {
    calls++
    if (calls === 1) {
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),params.get('code_challenge'))
      assert.equal(body.get('redirect_uri'),params.get('redirect_uri'))
      return {access_token:randomUUID(),expires_in:2,refresh_token:randomUUID()}
    }
    assert.equal(body.get('grant_type'),'refresh_token')
    return {access_token:fake.token,expires_in:3600}
  }
  callback.searchParams.set('state',params.get('state'))
  const answer = await fetch(callback)
  assert.equal(answer.status,200)
  assert.ok(!(await answer.text()).includes(fake.token))
  await completed
  assert.deepEqual(await Promise.all([auth.token(),auth.token()]),[fake.token,fake.token])
  assert.equal(calls,2)
  auth.disconnect()
  await assert.rejects(auth.token(),/再接続/)
})

test('canceling Google consent or a pending request leaves no usable token', async t => {
  const auth = googleAuth(fakeYouTube().options)
  t.after(auth.disconnect)
  const consent = await auth.begin()
  const params = new URL(consent.url).searchParams
  const callback = new URL(params.get('redirect_uri'))
  callback.search = new URLSearchParams({error:'access_denied',state:params.get('state')})
  assert.equal((await fetch(callback)).status,400)
  await assert.rejects(consent.completed,/中止/)
  const next = await auth.begin()
  auth.disconnect()
  await assert.rejects(next.completed,/中止/)
  await assert.rejects(auth.token(),/再接続/)
})

test('broadcast creation requires audience and scope, preserves the exact schedule, and binds without exposing keys', async t => {
  const {api,fake,dir} = await fixture(t)
  const form = schedule()
  for (const invalid of [{kids:null},{start:'yesterday'},{title:''},{privacy:'all'},{description:'あ'.repeat(2000)}])
    await assert.rejects(api.create({...form,...invalid}))
  assert.equal(fake.events.length,0)
  const event = await api.create(form)
  assert.equal(event.state,'created')
  assert.equal(event.start,form.start)
  assert.equal(event.privacy,'private')
  assert.equal(event.kids,false)
  assert.ok(event.monitor && !event.autoStart && !event.autoStop)
  const stream = await api.createStream({title:'専用ストリーム'})
  assert.ok(stream.reusable)
  assert.doesNotMatch(JSON.stringify(await api.streams()),/never-return-this/)
  assert.equal((await api.bind(event.id,stream.id)).streamId,stream.id)
  await api.bind(event.id,stream.id)
  assert.equal(fake.calls.filter(c => c.path.endsWith('/bind')).length,1)
  assert.equal((await api.broadcasts()).length,1)
  assert.deepEqual(await readdir(dir),[])
  fake.events[0].snippet.channelId = 'unexpected'
  await assert.rejects(api.broadcast(event.id),/チャンネル/)
})

test('a network loss after either insert blocks duplicate attempts even across a restart', async t => {
  const {client,fake,dir} = await fixture(t)
  for (const action of ['create','createStream']) {
    const first = client()
    await first.connect()
    fake.loseResponse = true
    await assert.rejects(first[action](schedule()),/応答/)
    first.close()
    fake.loseResponse = false
    const second = client()
    await second.connect()
    assert.ok(second.pending())
    const [file] = await readdir(dir)
    const contents = await readFile(join(dir,file),'utf8')
    assert.ok(!contents.includes(fake.token) && !contents.includes(schedule().title))
    await assert.rejects(second[action](schedule()),/前回/)
    assert.equal((await second[action === 'create' ? 'broadcasts' : 'streams']()).length,1)
    await second.acknowledge()
    assert.deepEqual(await readdir(dir),[])
  }
})

test('pagination retains every stream and reports quota without echoing provider error contents', async t => {
  const {api,fake} = await fixture(t)
  fake.before = ({path,params}) => {
    if (path === 'liveStreams') return Response.json({
      items:[{id:params.pageToken || 'first',snippet:{channelId:fake.channelId},status:{streamStatus:'ready'}}],
      nextPageToken:params.pageToken ? undefined : 'second'})
    return Response.json({error:{message:'private data',errors:[{reason:'quotaExceeded'}]}},{status:403})
  }
  assert.deepEqual((await api.streams()).map(item => item.id),['first','second'])
  await assert.rejects(api.broadcasts(),error => error.reason === 'quotaExceeded' && !error.message.includes('private data'))
})
