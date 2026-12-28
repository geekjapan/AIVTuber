import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export function fakeYouTube(stateDir) {
  const calls = [], events = [], streams = [], pages = []
  const channelId = 'test-channel'
  const token = randomUUID()
  const fake = {
    events,streams,calls,pages,channelId,
    options:{stateDir,clientId:'offline-test',clientSecret:randomUUID(),request},
    token,onToken:() => ({access_token:token,expires_in:3600,refresh_token:randomUUID()})
  }
  async function request(url,opts) {
    url = new URL(url)
    assert.equal(opts.redirect,'error')
    if (url.hostname === 'oauth2.googleapis.com') return Response.json(fake.onToken(opts.body))
    assert.equal(url.origin,'https://youtube.googleapis.com')
    assert.ok(opts.headers.Authorization === 'Bearer '+token)
    const path = url.pathname.slice('/youtube/v3/'.length)
    const params = Object.fromEntries(url.searchParams)
    const body = opts.body && JSON.parse(opts.body)
    const call = {path,method:opts.method,params,body}
    calls.push(call)
    const override = await fake.before?.(call,opts.signal)
    if (override) return override
    if (path === 'channels') return Response.json({items:[{id:channelId,snippet:{title:'練習チャンネル'}}]})
    if (path === 'liveChat/messages') return Response.json(pages.shift() ??
      {items:[],pollingIntervalMillis:5000,nextPageToken:'end'})
    const list = path.startsWith('liveBroadcasts') ? events : streams
    if (opts.method === 'GET') {
      let items = list
      if (params.id) items = items.filter(e => e.id === params.id)
      if (params.broadcastStatus) items = items.filter(e => {
        const live = ['testing','live','testStarting','liveStarting'].includes(e.status.lifeCycleStatus)
        return e.status.lifeCycleStatus !== 'complete' && (params.broadcastStatus === 'active') === live
      })
      return Response.json({items})
    }
    if (params.id) {
      const event = events.find(e => e.id === params.id)
      if (path === 'liveBroadcasts/bind') {
        event.contentDetails.boundStreamId = params.streamId
        event.status.lifeCycleStatus = 'ready'
      } else if (path === 'liveBroadcasts/transition') event.status.lifeCycleStatus = params.broadcastStatus
      else assert.fail('Unexpected operation')
      return Response.json({id:params.id})
    }
    assert.ok(params.part.split(',').includes('id'))
    const id = path+'-'+list.length
    const record = {...body,id,snippet:{...body.snippet,channelId}}
    if (list === events) {
      record.status.lifeCycleStatus = 'created'
      record.snippet.liveChatId = 'chat-private'
    } else {
      record.status = {streamStatus:'ready'}
      record.cdn.ingestionInfo = {streamName:'never-return-this'}
    }
    list.push(record)
    if (fake.loseResponse) throw new Error('Response lost')
    return Response.json({id})
  }
  return fake
}

export function schedule() {
  return {title:'こはくの練習配信',description:'試験',privacy:'private',kids:false,
    start:new Date(Date.now()+3600000).toISOString()}
}
