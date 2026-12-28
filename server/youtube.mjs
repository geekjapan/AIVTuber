import { createHash } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LiveError } from './google-auth.mjs'

const parts = 'id,snippet,status,contentDetails'
const fields = {
  liveBroadcasts:'id,snippet(channelId,title,scheduledStartTime,liveChatId),status(lifeCycleStatus,privacyStatus,madeForKids,selfDeclaredMadeForKids),contentDetails(boundStreamId,enableAutoStart,enableAutoStop,monitorStream/enableMonitorStream,recordFromStart)',
  liveStreams:'id,snippet(channelId,title),status(streamStatus,healthStatus/status),contentDetails/isReusable,cdn/ingestionType'
}
const reasons = {
  liveStreamingNotEnabled:'このチャンネルでライブ配信を有効にしてください。',
  livePermissionBlocked:'このチャンネルでは配信が制限されています。',
  insufficientPermissions:'チャンネルの権限を確認して再接続してください。',
  liveChatDisabled:'この配信ではチャットを利用できません。',
  liveChatEnded:'チャットが終了しました。',
  liveChatNotFound:'チャットが見つかりません。',
  quotaExceeded:'YouTube API の利用枠に達しました。',
  dailyLimitExceeded:'YouTube API の利用枠に達しました。',
  invalidPageToken:'コメントの位置を再取得します。',
  invalidTransition:'配信状態が変わりました。最新の状態を確認してください。',
  errorStreamInactive:'YouTube で映像の受信を確認できません。',
  rateLimitExceeded:'YouTube の受信間隔を調整中です。'
}

function summarize(item,kind) {
  const {id,snippet,status,contentDetails:details = {}} = item
  const common = {id,title:snippet.title}
  if (kind === 'liveStreams') return {...common,state:status.streamStatus,health:status.healthStatus?.status,
    reusable:details.isReusable !== false && item.cdn?.ingestionType === 'rtmp'}
  return {...common,state:status.lifeCycleStatus,privacy:status.privacyStatus,
    kids:Boolean(status.madeForKids || status.selfDeclaredMadeForKids),start:snippet.scheduledStartTime,
    streamId:details.boundStreamId,chatId:snippet.liveChatId,autoStart:details.enableAutoStart === true,
    autoStop:details.enableAutoStop === true,monitor:details.monitorStream?.enableMonitorStream === true,
    record:details.recordFromStart !== false}
}

function insertBody(kind,input) {
  const title = typeof input.title === 'string' && input.title.trim()
  if (!title || title.length > 100 || /[<>\p{Cc}]/u.test(title)) throw new LiveError('タイトルを1〜100文字で入力してください。')
  if (kind === 'liveStreams') return {snippet:{title},contentDetails:{isReusable:true},
    cdn:{ingestionType:'rtmp',frameRate:'variable',resolution:'variable'}}
  const {description = '',start,privacy,kids} = input
  if (typeof description !== 'string' || Buffer.byteLength(description)>5000 || /[<>]/.test(description))
    throw new LiveError('説明を5,000バイト以内で入力してください。')
  if (typeof start !== 'string' || !Number.isFinite(Date.parse(start)) || Date.parse(start)<Date.now())
    throw new LiveError('開始日時を現在より後に設定してください。')
  if (!['private','unlisted','public'].includes(privacy) || typeof kids !== 'boolean')
    throw new LiveError('公開範囲と子ども向け設定を選択してください。')
  return {snippet:{title,description,scheduledStartTime:new Date(start).toISOString()},
    status:{privacyStatus:privacy,selfDeclaredMadeForKids:kids},
    contentDetails:{enableAutoStart:false,enableAutoStop:false,recordFromStart:true,
      monitorStream:{enableMonitorStream:true,broadcastStreamDelayMs:0}}}
}

export function youtube(auth,{request = fetch, stateDir = 'local'} = {}) {
  let channel, marker, pending
  const session = new AbortController()
  async function api(path,params,body,{signal,beforeSend} = {}) {
    const token = await auth.token()
    const url = new URL('https://youtube.googleapis.com/youtube/v3/'+path)
    url.search = new URLSearchParams(params)
    let result,data
    beforeSend?.()
    try {
      result = await request(url,{method:body === undefined ? 'GET' : 'POST',redirect:'error',
        signal:AbortSignal.any([session.signal,AbortSignal.timeout(15000),...(signal ? [signal] : [])]),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:body ? JSON.stringify(body) : undefined})
      data = await result.json()
    } catch {
      throw new LiveError('YouTube の応答を確認できません。最新の状態を取得してください。','network')
    }
    if (!result.ok) {
      const reason = data.error?.errors?.[0]?.reason
      if (result.status === 401) throw new LiveError('Google に再接続してください。','auth')
      if (result.status >= 500 || result.status === 408) throw new LiveError('YouTube が一時的に応答できません。','network')
      if (result.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
        const error = new LiveError(reasons.rateLimitExceeded,'rateLimitExceeded')
        error.retry = Number(result.headers.get('Retry-After'))*1000
        throw error
      }
      if (Object.hasOwn(reasons,reason)) throw new LiveError(reasons[reason],reason)
      throw new LiveError('YouTube が操作を受け付けませんでした。権限と配信設定を確認してください。','rejected')
    }
    return data
  }
  async function connect() {
    const {items} = await api('channels',{part:'id,snippet',mine:true,fields:'items(id,snippet(title,thumbnails/default/url))'})
    if (items?.length !== 1 || !items[0].id) throw new LiveError('Google で配信するチャンネルを1つ選択してください。')
    const {id,snippet} = items[0]
    const icon = snippet.thumbnails?.default?.url
    channel = {id,title:snippet.title,icon:/^https:\/\/yt3\.(ggpht|googleusercontent)\.com\//.test(icon) ? icon : undefined}
    marker = join(stateDir,'pending-'+createHash('sha256').update(id).digest('hex')+'.json')
    try { pending = JSON.parse(await readFile(marker,'utf8')) }
    catch (error) {
      if (error instanceof SyntaxError) pending = {kind:'unknown'}
      else if (error.code !== 'ENOENT') throw new LiveError('前回の配信準備の記録を確認できません。')
    }
    return channel
  }
  async function list(kind,params) {
    const items = []
    let pageToken
    const pages = new Set()
    do {
      const data = await api(kind,{part:parts+(kind === 'liveStreams' ? ',cdn' : ''),...params,
        fields:'nextPageToken,items('+fields[kind]+')',maxResults:50,...(pageToken && {pageToken})})
      for (const item of data.items ?? []) {
        if (item.snippet?.channelId !== channel.id) throw new LiveError('選択したチャンネルと一致しません。')
        items.push(summarize(item,kind))
      }
      pageToken = data.nextPageToken
      if (pageToken && pages.has(pageToken)) throw new LiveError('YouTube の一覧を取得できません。')
      pages.add(pageToken)
    } while (pageToken)
    return items
  }
  async function broadcasts() {
    const results = await Promise.all(['active','upcoming'].map(broadcastStatus =>
      list('liveBroadcasts',{broadcastStatus,broadcastType:'all'})))
    return results.flat()
  }
  async function one(kind,id) {
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw new LiveError('対象を選択してください。')
    const [item] = await list(kind,{id})
    if (item?.id !== id) throw new LiveError('対象が見つかりません。一覧を更新してください。')
    return item
  }
  async function acknowledge() {
    if (pending) await unlink(marker)
    pending = undefined
  }
  async function insert(kind,input) {
    if (pending) throw new LiveError('前回の作成結果を一覧と YouTube Studio で確認してください。')
    const body = insertBody(kind,input)
    await mkdir(stateDir,{recursive:true})
    const operation = {kind,time:new Date().toISOString()}
    try { await writeFile(marker,JSON.stringify(operation),{flag:'wx',mode:0o600,flush:true}) }
    catch { throw new LiveError('作成の重複を防ぐため、前回の処理と local の書き込み権限を確認してください。') }
    pending = operation
    let created
    try {
      created = await api(kind,{part:'id,'+Object.keys(body).join(','),fields:'id'},body)
    } catch (error) {
      if (error instanceof LiveError && error.reason !== 'network') await acknowledge()
      throw error
    }
    const result = await one(kind,created.id)
    if (result.title !== body.snippet.title || (kind === 'liveStreams' ? !result.reusable :
       (result.privacy !== input.privacy || result.kids !== input.kids || result.autoStart || result.autoStop ||
        !result.monitor || !result.record || Date.parse(result.start) !== Date.parse(body.snippet.scheduledStartTime))))
      throw new LiveError('作成結果が指定と異なります。YouTube Studio で確認してください。')
    await acknowledge()
    return result
  }
  async function bind(id,streamId) {
    const [event,stream] = await Promise.all([one('liveBroadcasts',id),one('liveStreams',streamId)])
    if (event.streamId === streamId) return event
    if (!['created','ready'].includes(event.state) || !stream.reusable || stream.state === 'active')
      throw new LiveError('準備中の枠と、使用していない RTMP 送信先を選択してください。')
    await api('liveBroadcasts/bind',{id,streamId,part:'id',fields:'id'},null)
    const bound = await one('liveBroadcasts',id)
    if (bound.streamId !== streamId) throw new LiveError('送信先を確認できません。一覧を更新してください。')
    return bound
  }
  return {
    connect,broadcasts,bind,acknowledge,
    pending:() => pending,
    streams:() => list('liveStreams',{mine:true}),
    create:input => insert('liveBroadcasts',input),
    createStream:input => insert('liveStreams',input),
    broadcast:id => one('liveBroadcasts',id),
    stream:id => one('liveStreams',id),
    transition:(id,broadcastStatus,beforeSend) =>
      api('liveBroadcasts/transition',{id,broadcastStatus,part:'id,status',fields:'id'},null,{beforeSend}),
    comments:(liveChatId,pageToken,signal) => api('liveChat/messages',{
      liveChatId,part:'id,snippet,authorDetails',...(pageToken && {pageToken}),
      fields:'nextPageToken,pollingIntervalMillis,offlineAt,items(id,snippet(type,publishedAt,authorChannelId,textMessageDetails/messageText,messageDeletedDetails/deletedMessageId,messageRetractedDetails/retractedMessageId,userBannedDetails/bannedUserDetails/channelId),authorDetails(isChatOwner,channelId))'
    },undefined,{signal}),
    close:() => session.abort()
  }
}
