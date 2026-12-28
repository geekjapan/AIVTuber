import test from 'node:test'
import assert from 'node:assert/strict'
import { LiveError } from '../server/google-auth.mjs'
import { createTurns } from '../server/turns.mjs'
import { chatIntake,receiveChat } from '../server/youtube-chat.mjs'

function comment(id,author = id,time = Date.now()) {
  return {id,snippet:{type:'textMessageEvent',authorChannelId:author,publishedAt:new Date(time).toISOString(),
    textMessageDetails:{messageText:'こんにちは '+id}}}
}

test('ignore history, owner, duplicates, stale posts, unsupported events and repeated authors', () => {
  let now = 50000
  const accepted = []
  const turns = {report(){},submit:item => accepted.push(item)}
  const intake = chatIntake({turns,channelId:'host',mode:'apple',now:() => now})
  intake.ready()
  intake.accept([comment('old','a',49999),comment('self','host',now),comment('one','a',now),comment('one','b',now),
    comment('flood','a',now),{id:'gift',snippet:{type:'superChatEvent'}}])
  now += 11000
  intake.accept([comment('two','a',now)])
  now += 40000
  intake.accept([comment('stale','b',now-31000)])
  assert.deepEqual(accepted.map(item => item.messageId),['one','two'])
})

test('moderation events cancel queued comments and delayed generation before playback', async () => {
  const task = Promise.withResolvers()
  const plays = []
  const turns = createTurns({generate:() => task.promise,play:packet => plays.push(packet),send(){},reset(){}})
  const intake = chatIntake({turns,channelId:'host',mode:'apple'})
  intake.ready()
  intake.accept(['one','two','three','four'].map(id => comment(id)))
  intake.accept([
    {id:'two',snippet:{type:'tombstone'}},
    {id:'ban',snippet:{type:'userBannedEvent',userBannedDetails:{bannedUserDetails:{channelId:'three'}}}},
    {id:'deleted',snippet:{type:'messageDeletedEvent',messageDeletedDetails:{deletedMessageId:'four'}}},
    {id:'withdrawn',snippet:{type:'messageRetractedEvent',messageRetractedDetails:{retractedMessageId:'one'}}}
  ])
  task.resolve('遅れた返答')
  await task.promise
  assert.deepEqual(plays,[])
  assert.equal(turns.busy(),false)
})

test('the reader observes empty cursors and server pacing, retries once, resyncs and never plays history',async () => {
  const requests = [],delays = [],accepted = [],states = []
  const sequence = [
    () => ({items:[comment('history')],nextPageToken:'first',pollingIntervalMillis:3200}),
    () => ({items:[],nextPageToken:'second',pollingIntervalMillis:9400}),
    () => { throw new LiveError('network','network') },
    () => ({items:[comment('new')],nextPageToken:'third',pollingIntervalMillis:1200}),
    () => { throw new LiveError('bad cursor','invalidPageToken') },
    () => ({items:[comment('replayed')],nextPageToken:'again',pollingIntervalMillis:5500}),
    () => ({offlineAt:'end',items:[comment('ended')]})
  ]
  const api = {async comments(id,cursor) {
    assert.equal(id,'chat')
    requests.push(cursor)
    return sequence.shift()()
  }}
  const turns = {report(){},submit:item => accepted.push(item)}
  await assert.rejects(receiveChat({api,program:{chatId:'chat'},channelId:'host',mode:'apple',
    signal:new AbortController().signal,status:data => states.push(data),turns,sleep:async ms => delays.push(ms)}),/終了/)
  assert.deepEqual(requests,[undefined,'first','second','second','third',undefined,'again'])
  assert.deepEqual(accepted.map(item => item.messageId),['new'])
  assert.equal(delays[0],3200)
  assert.equal(delays[1],9400)
  assert.ok(delays[2]>=9400 && delays[4]>=1200)
  assert.equal(delays[5],5500)
  assert.equal(states.at(-1).ready,true)
})

test('disabled chat and exhausted quota stop immediately, network retries are bounded', async () => {
  for (const reason of ['liveChatDisabled','quotaExceeded','auth','network']) {
    const failure = new LiveError('stop',reason)
    let calls = 0
    const api = {async comments(){ calls++; throw failure }}
    await assert.rejects(receiveChat({api,program:{chatId:'chat'},signal:new AbortController().signal,
      sleep:async () => {},status() {}}),error => error === failure)
    assert.equal(calls,reason === 'network' ? 5 : 1)
  }
})

test('cursor recovery still applies removals on a history page without replaying its text', async () => {
  const task = Promise.withResolvers()
  const plays = []
  const turns = createTurns({generate:() => task.promise,play:item => plays.push(item),send(){},reset(){}})
  const sequence = [
    () => ({items:[],nextPageToken:'a'}),
    () => ({items:[comment('one')],nextPageToken:'b'}),
    () => { throw new LiveError('resync','invalidPageToken') },
    () => ({items:[{id:'one',snippet:{type:'tombstone'}},comment('history')],nextPageToken:'c'}),
    () => ({offlineAt:'end'})
  ]
  await assert.rejects(receiveChat({api:{comments:async () => sequence.shift()()},turns,mode:'apple',channelId:'host',
    program:{chatId:'chat'},signal:new AbortController().signal,sleep:async () => {},status(){}}),/終了/)
  task.resolve('遅れた返事')
  await task.promise
  assert.equal(turns.busy(),false)
  assert.equal(plays.length,0)
})
