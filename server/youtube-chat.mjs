import { setTimeout as wait } from 'node:timers/promises'
import { LiveError } from './google-auth.mjs'

export function chatIntake({turns,channelId,mode,now = Date.now}) {
  const seen = new Set()
  const authors = new Map()
  let since
  return {
    ready() { since = now() },
    accept(items,history = false) {
      const time = now()
      for (const [author,until] of authors) if (until <= time) authors.delete(author)
      for (const {id,snippet,authorDetails} of items) {
        if (!id || !snippet) continue
        const deleted = snippet.type === 'tombstone' ? id :
          snippet.messageDeletedDetails?.deletedMessageId || snippet.messageRetractedDetails?.retractedMessageId
        const banned = snippet.userBannedDetails?.bannedUserDetails?.channelId
        if (deleted || banned) {
          if (deleted) seen.add(deleted)
          turns.drop(item => item.source === 'youtube' &&
            (deleted && item.messageId === deleted || banned && item.author === banned),'取り消し通知を反映しました。')
          continue
        }
        if (history || snippet.type !== 'textMessageEvent' || seen.has(id)) continue
        seen.add(id)
        const author = snippet.authorChannelId || authorDetails?.channelId
        const published = Date.parse(snippet.publishedAt)
        const text = snippet.textMessageDetails?.messageText
        if (!author || author === channelId || authorDetails?.isChatOwner || typeof text !== 'string') continue
        if (!Number.isFinite(published) || published < since || published < time-30000 || published > time+30000) continue
        if (authors.has(author)) {
          turns.report('同じ視聴者からの連投を見送りました。')
          continue
        }
        if (turns.submit({source:'youtube',mode,text,messageId:id,author})) authors.set(author,time+10000)
      }
      while (seen.size > 4000) seen.delete(seen.values().next().value)
    }
  }
}

export async function receiveChat({api,program,turns,channelId,mode,signal,status,sleep = wait}) {
  const intake = chatIntake({turns,channelId,mode})
  let cursor, interval = 5000, failures = 0
  while (!signal.aborted) {
    try {
      const page = await api.comments(program.chatId,cursor,signal)
      if (signal.aborted) return
      if (page.offlineAt || page.items?.some(item => item.snippet?.type === 'chatEndedEvent'))
        throw new LiveError('配信またはチャットが終了しました。','liveChatEnded')
      if (!page.nextPageToken) throw new LiveError('コメントの位置を取得できません。もう一度接続してください。')
      intake.accept(page.items ?? [],!cursor)
      if (!cursor) intake.ready()
      cursor = page.nextPageToken
      interval = Math.max(1000,Number(page.pollingIntervalMillis) || 5000)
      status({ready:true,interval})
      failures = 0
      await sleep(interval,undefined,{signal})
    } catch (error) {
      if (signal.aborted) return
      if (error.reason === 'invalidPageToken' && cursor) {
        cursor = undefined
        status({ready:false,note:'新しいコメント位置を確認中です。'})
      } else if (!['network','rateLimitExceeded'].includes(error.reason) || ++failures > 4) throw error
      else status({ready:false,note:'チャットに再接続中です。'})
      const delay = Math.max(interval,error.retry || 0,1000*2**failures)+Math.floor(Math.random()*500)
      await sleep(delay,undefined,{signal})
    }
  }
}
