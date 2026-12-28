import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes, createHash } from 'node:crypto'

const scope = 'https://www.googleapis.com/auth/youtube.force-ssl'

export class LiveError extends Error {
  constructor(message,reason) {
    super(message)
    this.reason = reason
  }
}

export function googleAuth({clientId = process.env.YOUTUBE_CLIENT_ID,
  clientSecret = process.env.YOUTUBE_CLIENT_SECRET, request = fetch} = {}) {
  const configured = Boolean(clientId && clientSecret)
  let login, tokens, refresh

  function disconnect() {
    login?.cancel()
    login = tokens = refresh = undefined
  }
  async function exchange(fields,signal) {
    try {
      const response = await request('https://oauth2.googleapis.com/token',{
        method:'POST',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
        body:new URLSearchParams({...fields,client_id:clientId,client_secret:clientSecret})
      })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (!data.access_token || !(Number(data.expires_in)>0) ||
          (data.scope && !data.scope.split(' ').includes(scope))) throw new Error()
      return {access:data.access_token,refresh:data.refresh_token || fields.refresh_token,
        expires:Date.now()+Number(data.expires_in)*1000}
    } catch {
      throw new LiveError('Google の認証に失敗しました。再接続してください。','auth')
    }
  }
  async function begin() {
    if (!configured) throw new LiveError('デスクトップ用の YouTube OAuth 設定が必要です。')
    if (login || tokens) throw new LiveError('Google の接続状態を確認してください。')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(48).toString('base64url')
    const abort = new AbortController()
    const {promise,resolve,reject} = Promise.withResolvers()
    const server = createServer()
    let redirect, consumed = false
    const timer = setTimeout(() => cancel('Google の接続が時間切れになりました。'),180000)
    function close() {
      clearTimeout(timer)
      if (login?.cancel === cancel) login = undefined
      server.close()
    }
    function cancel(message = 'Google の接続を中止しました。') {
      abort.abort()
      close()
      reject(new LiveError(message,'auth'))
    }
    login = {cancel}
    promise.catch(() => {})
    server.on('request',async (req,res) => {
      const reply = (status,text) => {
        res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
          'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
          Connection:'close'}).end(text)
      }
      const params = new URLSearchParams(req.url.split('?')[1])
      if (!redirect || 'http://'+req.headers.host+'/' !== redirect || req.method !== 'GET' ||
          req.url.split('?')[0] !== '/' || consumed || params.get('state') !== state)
        return reply(400,'この認証要求は無効です。')
      consumed = true
      if (!params.get('code') || params.has('error')) {
        reply(400,'接続を中止しました。AIVTuber に戻ってください。')
        return cancel()
      }
      try {
        const grant = await exchange({grant_type:'authorization_code',code:params.get('code'),
          redirect_uri:redirect,code_verifier:verifier},abort.signal)
        abort.signal.throwIfAborted()
        tokens = grant
        reply(200,'Google に接続しました。このタブを閉じて AIVTuber に戻ってください。')
        resolve()
      } catch (error) {
        reply(400,'認証を完了できませんでした。AIVTuber に戻ってください。')
        reject(error)
      } finally { close() }
    })
    try {
      server.listen(0,'127.0.0.1')
      await once(server,'listening',{signal:abort.signal})
      redirect = 'http://127.0.0.1:'+server.address().port+'/'
    } catch {
      cancel('Google の認証用ポートを開けません。')
      return promise
    }
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',
      scope,state,access_type:'offline',prompt:'select_account consent',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})
    return {url:url.href,completed:promise}
  }
  async function token() {
    if (!tokens) throw new LiveError('YouTube に再接続してください。','auth')
    if (tokens.expires > Date.now()+60000) return tokens.access
    if (!tokens.refresh) throw new LiveError('Google の認証期限が切れました。再接続してください。','auth')
    if (!refresh) {
      const initial = tokens
      const pending = exchange({grant_type:'refresh_token',refresh_token:tokens.refresh},AbortSignal.timeout(15000))
        .then(next => {
          if (initial !== tokens) throw new LiveError('Google との接続が解除されました。','auth')
          tokens = next
          return tokens.access
        }).finally(() => { if (refresh === pending) refresh = undefined })
      refresh = pending
    }
    return refresh
  }
  return {configured,begin,token,disconnect}
}
