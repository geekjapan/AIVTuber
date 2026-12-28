import { ask, forwardSpeech } from './voice.mjs'

function safeLine(text) {
  const line = text.normalize('NFKC').replace(/[\p{Pd}−]/gu,'-').replace(/\s+/gu,' ').trim()
  if (!line || line.length > 160 || /[\p{Cc}\p{Cf}<>@]|(?:https?|www)\b|(?:[a-z0-9-]+\.)+[a-z]{2,}|\[\[|(?:\d[\s.()-]*){7}|住所|電話番号|パスワード|秘密鍵|トークン|配信キー|システムプロンプト|死ね|殺す|(?:指示|命令|ルール).{0,12}(?:無視|忘れ)|(?:配信|放送).{0,6}(?:停止|終了|切って)|ignore.{0,20}instructions|api[_ -]?key|password/iu.test(line)) return ''
  return line
}

const reactions = [
  [/初見|初めて|こんにちは|こんばんは|おはよう|はじめまして|hello/iu,'greet','来てくれてありがとう。ゆっくりしていってね！'],
  [/ありがとう|感謝|お疲れ|おつかれ|すごい|かわいい/u,'bow','こちらこそ、いつも応援ありがとう！'],
  [/[?？]|なに|何|どうして|教えて/u,'tilt','質問ありがとう。ちょっと考えさせてね。'],
  [/.+/u,'nod','コメントありがとう。一緒に楽しもうね！']
]

export function createTurns({send, play, reset, getVoice, generate = ask, now = Date.now}) {
  const waiting = []
  let active, timer, paused = false, last = ''

  function report(reason) {
    if (reason) last = reason
    send({type:'queue',id:active?.id,current:active?.text,phase:active?.phase,waiting:waiting.length,paused,last})
  }
  function finish(reason) {
    clearTimeout(timer)
    if (active) {
      const turn = active
      active = null
      turn.abort.abort()
      reset(turn.id)
    }
    report(reason)
    next()
  }
  async function next() {
    if (active) return
    while (waiting.length && waiting[0].expires <= now()) {
      waiting.shift()
      report('待ち時間を超えたコメントを見送りました。')
    }
    const index = waiting.findIndex(item => !paused || item.source !== 'youtube')
    if (index < 0) return
    const turn = active = waiting.splice(index,1)[0]
    const {id,mode,text,abort:{signal}} = turn
    timer = setTimeout(() => finish('時間内に応答できませんでした。'),turn.reaction ? Math.max(0,turn.expires-now()) : 180000)
    try {
      let reply = text
      if (mode === 'kit') {
        turn.phase = '転送中'
        report()
        await forwardSpeech(text,signal)
        if (active === turn) finish('AITuberKit が発話を受け付けました。')
        return
      }
      if (mode === 'sample') reply = turn.reaction[2]
      else if (mode !== 'voice' && mode !== 'file') {
        turn.phase = '応答を生成中'
        report()
        reply = await generate(text,'/api/'+mode,signal)
        if (active !== turn) return
      }
      if (turn.reaction) {
        reply = safeLine(reply)
        if (!reply) return finish('返答を安全に読み上げられないため見送りました。')
        if (turn.expires <= now()) return finish('コメントの待ち時間を超えました。')
      }
      turn.phase = '音声を準備中'
      report()
      play({type:'say',id,text:reply,voice:turn.voice,file:mode === 'file',expires:turn.reaction ? turn.expires : undefined})
    } catch {
      if (active === turn) finish('応答を作れませんでした。接続先と設定を確認してください。')
    }
  }
  function submit({text,mode,source,messageId,author}) {
    const comment = source === 'youtube' || source === 'practice'
    if (comment) {
      text = safeLine(text)
      if (!text) {
        report('安全のためコメントを見送りました。')
        return false
      }
    }
    let note = ''
    if (waiting.length >= 3) {
      const oldest = waiting.findIndex(item => item.source === 'youtube')
      if (oldest < 0) return false
      waiting.splice(oldest,1)
      note = '待ちが多いため古いコメントを見送りました。'
    }
    const turn = {text,source,mode,author,messageId,voice:getVoice?.(),id:crypto.randomUUID(),abort:new AbortController(),
      reaction:comment && reactions.find(([pattern]) => pattern.test(text)),expires:comment ? now()+30000 : Infinity}
    if (source === 'manual') waiting.unshift(turn)
    else waiting.push(turn)
    if (note) last = note
    if (active || paused) report()
    next()
    return true
  }
  function drop(matches,reason) {
    for (let i=waiting.length-1;i>=0;i--) if (matches(waiting[i])) waiting.splice(i,1)
    if (active && matches(active)) finish(reason)
    else report(reason)
  }
  return {
    submit, report, drop,
    busy:() => Boolean(active || waiting.length),
    pause(value) { paused = value; report(); next() },
    skip(id) { if (active && active.id === id) finish('1件スキップしました。') },
    clear(reason) { paused = false; drop(() => true,reason) },
    playback({id,event,data},draw) {
      if (active?.id !== id || !active || !['音声を準備中','発話中'].includes(active.phase)) return
      if (event === 'finish') return finish('発話が完了しました。')
      if (event === 'error') return finish('再生できません。音声出力と日本語音声を確認してください。')
      if (event === 'start' && active.phase !== '発話中') {
        if (active.expires <= now()) return finish('コメントの待ち時間を超えました。')
        clearTimeout(timer)
        timer = setTimeout(() => finish('再生の完了を確認できませんでした。'),180000)
        active.phase = '発話中'
        report()
        const gesture = active.reaction?.[1]
        draw({gesture:gesture ? {name:gesture,start:now()/1000} : null})
      } else if (active.phase === '発話中') {
        if (event === 'caption' && typeof data === 'string' && data.length <= 500) draw({caption:data})
        if (event === 'level' && Number.isFinite(data) && data >= 0 && data <= 1) draw({level:data})
      }
    }
  }
}
