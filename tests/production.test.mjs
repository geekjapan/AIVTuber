import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { WebSocket } from 'ws'
import { startStudio } from '../server/main.mjs'

const run = promisify(execFile)

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(),'aivtuber-test-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  return dir
}

test('OBS collection references its own inputs and leaves existing scenes untouched', async t => {
  const cwd = await scratch(t)
  const generate = (...args) => run(process.execPath,[resolve('tools/obs.mjs'),...args],{
    cwd, env:{...process.env, PORT:'4455'}
  })
  for (const persona of [false,true]) {
    const args = persona ? ['--persona'] : []
    await generate(...args)
    const file = join(cwd,'local',persona ? 'AIVTuber-Persona.json' : 'AIVTuber.json')
    const doc = JSON.parse(await readFile(file))
    const scene = doc.sources.pop()
    assert.equal(doc.current_scene,scene.name)
    assert.deepEqual(scene.settings.items.map(i => i.source_uuid),doc.sources.map(s => s.uuid))
    assert.equal(doc.sources.at(-1).settings.url,'http://127.0.0.1:4455/stage'+(persona?'?captions':''))
    if (persona) assert.equal(doc.sources[0].settings.spoutsenders,'Live2D')
    else {
      assert.equal(doc.sources[0].settings.url,'http://127.0.0.1:4455/audio')
      assert.equal(doc.sources[0].settings.reroute_audio,true)
      assert.equal(doc.sources[0].mixers,1)
    }
    await assert.rejects(generate(...args),/EEXIST/)
    assert.deepEqual(JSON.parse(await readFile(file)).sources.at(-1),scene)
  }
})

test('the studio downloads a fresh OBS collection for its running port', async t => {
  const app = await startStudio(0)
  t.after(() => app.close())
  const response = await fetch(app.url+'/obs/AIVTuber.json')
  assert.match(response.headers.get('Content-Disposition'),/^attachment/)
  const doc = await response.json()
  assert.deepEqual(doc.sources.slice(0,2).map(input => input.settings.url),[app.url+'/audio',app.url+'/stage'])
})

test('a live wink becomes a one-second Cubism motion with correct timing and curve counts', {
  skip:!existsSync('upstream/live2d-add-motion-sample-web-ui/tools/gen_motions.py') && 'initialize Live2D Add Motion first'
}, async t => {
  const dir = await scratch(t)
  const app = await startStudio(0)
  t.after(() => app.close())
  const src = new WebSocket(app.url.replace('http:','ws:')+'/control',{origin:app.url})
  await once(src,'open')
  src.send(JSON.stringify({type:'expression',value:'wink'}))
  const file = join(dir,'take.motion3.json')
  await run(process.execPath,['tools/motion.mjs',file,'1'],{
    env:{...process.env,PORT:new URL(app.url).port},timeout:10000
  })
  const {Version,Meta,Curves} = JSON.parse(await readFile(file))
  assert.equal(Version,3)
  assert.equal(Meta.CurveCount,10)
  assert.equal(Meta.TotalSegmentCount,300)
  assert.equal(Meta.Duration,1)
  assert.equal(Curves.find(c => c.Id === 'ParamEyeLOpen').Segments[1],0)
  assert.equal(Curves.find(c => c.Id === 'ParamMouthForm').Segments[1],1)
  for (const curve of Curves) assert.equal(curve.Segments.at(-2),1)
})
