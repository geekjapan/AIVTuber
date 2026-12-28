import { youtubeSetup, eventLabel } from './youtube.js'

const $ = id => document.getElementById(id)

export function livePanel({send,notify,enable,silence}) {
  let state = {}, audio = {}, currentId
  function command(action,data) {
    send('live',{action,channelId:state.channel?.id,...data})
  }
  const youtube = youtubeSetup(command)
  $('check-obs').onclick = () => command('checkObs')
  $('cancel-preview').onclick = () => command('cancelPreview')
  const prompts = {
    preview:'OBS の配信サービスと専用キーを確認しましたか？ YouTube に映像と音声を送信します。',
    start:'YouTube Studio で映像と音声を確認しましたか？ この公開範囲で本番配信を開始します。',
    end:'自動応答を停止し、YouTube 配信を終了して OBS の送信を止めますか？',
    stopVideo:'このアプリから開始した OBS の送信全体を停止しますか？ YouTube の枠は終了しません。'
  }
  function confirmAction(action) {
    const {program,channel} = state
    const description = program && action !== 'stopVideo' ? [channel.title,eventLabel(program),'枠 '+program.id,
      '送信先 '+program.streamId,program.record ? '録画あり' : '録画なし'] : ['AIVTuber 専用 OBS']
    if (confirm([...description,'',prompts[action]].join('\n')))
      command(action,{id:program?.id,streamId:program?.streamId,privacy:program?.privacy,checked:true})
  }
  $('send-preview').onclick = () => confirmAction('preview')
  $('go-live').onclick = () => confirmAction('start')
  $('end-live').onclick = () => confirmAction('end')
  $('stop-video').onclick = () => confirmAction('stopVideo')
  function transmission() {
    const {program,obs,busy,managed,phase,chat} = state
    if (!obs) return
    const onAir = program?.state === 'live'
    const outputReady = audio.selected && audio.ready
    $('obs-status').textContent = obs.uncertain ? 'OBS 停止を要確認' : !obs.configured ? 'OBS 未設定' : !obs.connected ? 'OBS 未接続' :
      obs.reconnecting ? 'OBS 再接続中' : !obs.verified ? (obs.active ? 'OBS 送出中・要確認' : 'OBS 要確認') :
      obs.active ? 'OBS 送出中' : 'OBS 接続済み'
    $('check-obs').disabled = !obs.configured || Boolean(busy)
    $('output').disabled = Boolean(busy || obs.owned || chat)
    $('transmission').hidden = !program && !obs.owned
    $('send-preview').hidden = obs.owned || !['ready','testing'].includes(program?.state)
    $('send-preview').disabled = Boolean(busy || !outputReady || !obs.configured || obs.active)
    $('go-live').hidden = !managed || program?.state !== 'testing' || !obs.owned
    $('go-live').disabled = Boolean(busy || !outputReady || !obs.active || !obs.verified || obs.reconnecting)
    $('end-live').hidden = !managed || !onAir
    $('end-live').disabled = Boolean(busy)
    $('stop-video').hidden = !obs.owned
    $('stop-video').disabled = Boolean(busy)
    $('cancel-preview').hidden = busy !== 'preview'
    $('broadcast-state').textContent = phase || (onAir ? '配信中' : program?.state === 'testing' ? 'プレビュー' :
      program?.state === 'complete' ? '配信終了' : program ? '配信準備' : 'ローカル練習')
    $('practice-box').hidden = onAir || obs.owned
    const model = $('engine').value
    $('automatic').disabled = !chat && Boolean(busy || program?.kids || !model || model === 'sample' ||
      !managed || !obs.owned || !obs.verified || !obs.connected || !obs.active || obs.reconnecting || !outputReady)
    $('live-message').textContent = obs.uncertain ? 'OBS の状態を確認し、必要なら OBS で送信を停止してください。' :
      audio.missing ? '「声」で音声データを修復してください。' :
      audio.selected && !audio.ready ? 'OBS の専用音声が切断されました。シーンと音声ソースを確認してください。' : state.message || ''
    $('engine-label').textContent = onAir || obs.owned ? '応答モデル' : 'テストコメント'
    $('open-live').classList.toggle('on-air',onAir)
    $('open-live').querySelector('span').textContent = onAir ? '配信中' : '配信'
  }
  $('output').onchange = () => send('output',$('output').value === 'obs')
  $('automatic').onclick = () => {
    if (state.chat) return command('off')
    enable()
    command('auto',{id:state.program.id,mode:$('engine').value})
  }
  $('pause').onclick = () => command('pause',{paused:$('pause').getAttribute('aria-pressed') !== 'true'})
  function panel(open) {
    $('live').hidden = !open
    $('avatar-controls').hidden = open
    $('open-live').setAttribute('aria-pressed',open)
  }
  $('open-live').onclick = () => panel($('live').hidden)
  $('back').onclick = () => panel(false)
  $('silence').onclick = silence
  $('skip').onclick = () => send('skip',currentId)
  $('practice').onsubmit = event => {
    event.preventDefault()
    const text = $('practice-text').value.trim()
    if (!text) return notify('テストコメントを入力してください。')
    enable()
    send('practice',{mode:$('engine').value,text})
    $('practice-text').select()
  }
  function queue({id,phase,current,waiting,last,paused = false}) {
    currentId = id
    $('pause').setAttribute('aria-pressed',paused)
    $('pause').textContent = paused ? '再開' : '一時停止'
    $('waiting').textContent = '待ち ' + waiting + ' 件'
    $('phase').textContent = phase || '待機中'
    $('current').textContent = current || 'コメントを受け取るとここに表示します。'
    $('decision').textContent = last || ''
    $('skip').disabled = !phase
  }
  return {
    queue,
    output({selected,ready,voice,voices}) {
      audio = {selected,ready,missing:!voices.includes(voice)}
      $('output').value = selected ? 'obs' : 'local'
      $('output').options[1].text = ready ? 'OBS 専用音声' : audio.missing ? '音声を修復' :
        voice === 'browser' ? 'mio / yamato を選択' : 'OBS 未接続'
      $('output').options[1].disabled = !ready
      transmission()
    },
    authorize:youtube.authorize,
    update(event) {
      state = event
      youtube.render(event)
      const {program,chat} = event
      const onAir = program?.state === 'live'
      $('chat-controls').hidden = !onAir
      const engine = $('engine')
      const sample = engine.querySelector('[value=sample]')
      if (sample) sample.disabled = onAir
      if (onAir && engine.value === 'sample') engine.selectedIndex = 0
      const usable = engine.value && engine.value !== 'sample'
      engine.disabled = Boolean(chat)
      transmission()
      $('automatic').textContent = chat ? '自動応答を停止' : '自動応答を開始'
      $('pause').hidden = !chat
      $('chat-state').textContent = chat?.ready ? '新着を受信中 ・ 約'+(chat.interval/1000)+'秒ごとに更新' :
        chat?.note || (program?.kids ? '子ども向けのためチャットが使えません。' :
          !usable ? '端末内の応答モデルが必要です。' : '有効にした後の新着コメントに返答します。')
    },
    setup(event) {
      $('open-live').disabled = false
      const engine = $('engine')
      engine.options.length = 0
      if (event.apple) engine.add(new Option('Apple AI','apple'))
      if (event.llm) engine.add(new Option('ローカルAI','chat'))
      engine.add(new Option('定型文','sample'))
      queue({waiting:0})
    },
    disconnect() {
      state = {}
      youtube.close()
      $('open-live').disabled = true
      queue({waiting:0})
    }
  }
}
