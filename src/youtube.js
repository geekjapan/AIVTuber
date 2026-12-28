const $ = id => document.getElementById(id)
const privacy = {private:'非公開',unlisted:'限定公開',public:'公開'}
const states = {created:'未設定',ready:'準備完了',testing:'プレビュー',testStarting:'プレビュー確認中',
  liveStarting:'配信開始中',live:'配信中',complete:'配信終了',revoked:'配信停止'}

export function eventLabel(event) {
  return event.title+' ・ '+privacy[event.privacy]+' ・ '+(states[event.state] || '確認中')
}

function choices(select,items,selected,empty) {
  const previous = selected ?? select.value
  select.replaceChildren(new Option(empty,''),...items.map(item => new Option(item.title+'  ('+item.id+')',item.id)))
  if (items.some(item => item.id === previous)) select.value = previous
}

export function youtubeSetup(command) {
  let state = {}, popup
  const form = $('create-program')
  const streams = $('stream-list')
  const programs = $('program-list')
  const dialog = $('setup-live')
  $('zone').textContent = '開始日時（'+Intl.DateTimeFormat().resolvedOptions().timeZone+'）'
  $('prepare').onclick = () => {
    if (!form.elements.start.value) {
      const next = new Date(Date.now()+15*60000)
      form.elements.start.value = new Date(next.getTime()-next.getTimezoneOffset()*60000).toISOString().slice(0,16)
    }
    dialog.showModal()
  }
  $('close-live').onclick = () => dialog.close()
  $('login').onclick = () => {
    if (state.channel || state.busy === 'login') return command('logout')
    popup = window.open('about:blank','_blank')
    if (popup) popup.opener = null
    command('login')
  }
  $('refresh').onclick = () => command('refresh')
  $('choose').onclick = () => command('select',{id:programs.value})
  $('bind').onclick = () => {
    if (confirm('「'+state.program.title+'」に「'+streams.selectedOptions[0].text+'」を紐付けますか？'))
      command('bind',{id:state.program.id,streamId:streams.value})
  }
  $('acknowledge').onclick = () => {
    if (confirm('YouTube Studio で前回の作成結果を確認しましたか？ 既存の枠や送信先は一覧から選択できます。'))
      command('acknowledge',{checked:true})
  }
  form.onsubmit = event => {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(form))
    data.kids = data.kids === 'yes'
    const start = new Date(data.start)
    data.start = start.toISOString()
    if (confirm([state.channel.title+' に配信枠を作成しますか？',data.title,start.toLocaleString('ja-JP'),
      privacy[data.privacy],data.kids ? '子ども向け' : '子ども向けではありません'].join('\n'))) command('create',data)
  }
  $('create-stream').onsubmit = event => {
    event.preventDefault()
    const title = event.target.elements.title.value
    if (confirm(state.channel.title+' に送信先「'+title+'」を作成しますか？')) command('createStream',{title})
  }
  function buttons() {
    $('choose').disabled = !programs.value || Boolean(state.busy)
    $('bind').disabled = !state.program || !streams.value || Boolean(state.busy) ||
      !['created','ready'].includes(state.program.state) || state.program.streamId === streams.value
  }
  programs.onchange = streams.onchange = buttons

  function render(next) {
    const {channel,program,busy,pending,configured,message} = next
    const previous = state
    state = next
    $('channel').textContent = channel?.title || '未接続'
    $('channel-icon').hidden = !channel?.icon
    if (channel?.icon) $('channel-icon').src = channel.icon
    else $('channel-icon').removeAttribute('src')
    $('login').textContent = channel ? '接続解除' : busy === 'login' ? '接続を中止' : 'YouTube に接続'
    $('login').disabled = !configured || Boolean(busy && busy !== 'login')
    $('login-note').textContent = channel ? 'チャンネル ID　'+channel.id : configured ?
      'Google で使用するチャンネルを選びます。認証情報は終了時に破棄します。' :
      '接続にはデスクトップ用 OAuth の YOUTUBE_CLIENT_ID と YOUTUBE_CLIENT_SECRET を設定して再起動してください。'
    if (busy !== 'login') {
      $('consent').hidden = true
      $('consent').removeAttribute('href')
      popup = null
    }
    $('live-info').textContent = busy === 'login' ? 'Google の接続を待っています。' : busy ? 'YouTube に確認中…' : message
    $('youtube-options').hidden = !channel
    $('uncertain').hidden = !pending
    for (const button of $('youtube-options').querySelectorAll('button')) button.disabled = Boolean(busy)
    for (const button of $('youtube-options').querySelectorAll('form button')) button.disabled = Boolean(busy || pending)
    choices(programs,next.broadcasts,program?.id,'作成済みの配信枠を選択')
    const created = previous.busy === 'createStream' && next.streams.length > previous.streams.length
    choices(streams,next.streams.filter(s => s.reusable),created ? next.streams[0].id : program?.streamId,'送信先を選択')
    if (program && previous.program?.id !== program.id) $('new-program').open = false
    $('program-summary').textContent = program ? [eventLabel(program),'ID '+program.id,
      program.start ? new Date(program.start).toLocaleString('ja-JP') : '',
      program.kids ? '子ども向け' : '子ども向けではありません',
      program.streamId ? '送信先 '+program.streamId : '送信先未設定'].filter(Boolean).join('\n') : ''
    $('selected').hidden = !program
    $('selected').textContent = program ? eventLabel(program) : ''
    buttons()
  }
  return {
    render,
    authorize(url) {
      if (state.busy !== 'login' || new URL(url).origin !== 'https://accounts.google.com') return
      $('consent').href = url
      $('consent').hidden = false
      if (popup && !popup.closed) popup.location.replace(url)
    },
    close() {
      dialog.close()
      $('consent').removeAttribute('href')
      popup = null
    }
  }
}
