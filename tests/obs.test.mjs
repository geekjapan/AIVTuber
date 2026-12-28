import test from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { obsStudio } from '../server/obs.mjs'
import { fakeObs } from './obs-fixture.mjs'

test('OBS rejects wrong credentials, unrelated profiles, hidden audio and a pre-existing broadcast', async t => {
  const fake = await fakeObs()
  const bad = obsStudio({...fake.options,obsPassword:'incorrect'},() => {})
  const obs = obsStudio(fake.options,() => {})
  t.after(async () => { bad.close(); obs.close(); await fake.close() })
  await assert.rejects(bad.check(fake.url),/認証/)
  assert.deepEqual(fake.calls,[])
  fake.profile = 'unrelated'
  await assert.rejects(obs.check(fake.url),/プロファイル/)
  fake.profile = 'AIVTuber'
  fake.muted = true
  await assert.rejects(obs.check(fake.url),/ミュート/)
  fake.muted = false
  fake.active = true
  await obs.check(fake.url)
  await assert.rejects(obs.start(),/既に/)
  await assert.rejects(obs.stop(),/だけ/)
  assert.ok(!fake.calls.includes('StartStream') && !fake.calls.includes('StopStream'))
  assert.ok(!fake.calls.includes('GetStreamServiceSettings'))
})

test('stream ownership ends with a stop event and cannot be used to stop a later unrelated stream', async t => {
  const fake = await fakeObs()
  const state = new EventEmitter()
  const obs = obsStudio(fake.options,() => state.emit('change'))
  t.after(async () => {obs.close();await fake.close()})
  await obs.check(fake.url)
  await obs.start()
  assert.ok(obs.status().owned && obs.status().active)
  fake.fail = 'StopStream'
  await assert.rejects(obs.stop(),/StopStream/)
  assert.ok(obs.status().owned)
  fake.fail = undefined
  await obs.stop()
  assert.ok(!obs.status().active && !obs.status().owned)
  await obs.start()
  const stopped = once(state,'change')
  fake.output(false)
  await stopped
  const started = once(state,'change')
  fake.output(true)
  await started
  assert.equal(obs.status().owned,false)
  await assert.rejects(obs.stop(),/だけ/)
  assert.equal(fake.active,true)
})

test('lost start receipt is reconciled on the same connection with an event and active readback', {timeout:9000},async t => {
  const fake = await fakeObs()
  const obs = obsStudio(fake.options,() => {})
  t.after(async () => {obs.close();await fake.close()})
  await obs.check(fake.url)
  fake.response = name => name !== 'StartStream'
  await obs.start()
  assert.ok(obs.status().owned && obs.status().active)
  assert.equal(fake.calls.filter(name => name === 'StartStream').length,1)
  await obs.stop()
  assert.equal(fake.active,false)
})

test('OBS notices lost audio routing, hidden scene items and changed browser settings', {timeout:3000}, async t => {
  const fake = await fakeObs()
  const state = new EventEmitter()
  const obs = obsStudio(fake.options,() => state.emit('change'))
  t.after(async () => {obs.close();await fake.close()})
  const inputName = 'AIVTuber voice'
  for (const change of [
    ['InputAudioTracksChanged',{inputName,inputAudioTracks:{1:false}},8],
    ['InputVolumeChanged',{inputName,inputVolumeMul:0},8],
    ['SceneItemEnableStateChanged',{sceneName:'AIVTuber',sceneItemEnabled:false},128],
    ['InputSettingsChanged',{inputName:'AIVTuber stage'},8]
  ]) {
    await obs.check(fake.url)
    assert.ok(obs.status().verified)
    const invalid = once(state,'change')
    fake.event(...change)
    await invalid
    assert.equal(obs.status().verified,false)
  }
})
