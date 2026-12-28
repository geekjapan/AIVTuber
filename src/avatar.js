import { IkiPlayer, PhysicsMotion, HairChainMotion } from '@ikijs/engine'
import { loadIkiModel, StandardParameter as P } from '@ikijs/format'
import { rigLayers } from './rig.js'
import { samplePose } from './pose.js'

async function iki(canvas, bytes) {
  const model = loadIkiModel(new TextDecoder().decode(bytes))
  const player = new IkiPlayer(canvas)
  try {
    const loaded = await player.load(model)
    if (loaded.failedTextures.length) throw new Error('テクスチャを読み込めません。')
    const set = (id, value) => player.setParameter(id,value)
    const get = id => player.getParameter(id)
    const physics = new PhysicsMotion(model.physics ?? [],model.parameters,get,set)
    const hair = new HairChainMotion(model.physicsChains ?? [],model.parameters,model.deformers ?? [],get,set)
    return {
      draw(p,now) {
        set(P.AngleX,p.yaw)
        set(P.AngleY,p.pitch)
        set(P.AngleZ,p.roll)
        set(P.BodyAngleX,p.yaw*.23)
        set(P.BodyAngleZ,p.roll*.16)
        set(P.EyeOpenLeft,p.left)
        set(P.EyeOpenRight,p.right)
        set(P.EyeballX,p.yaw/45)
        set(P.EyeballY,p.pitch/55)
        set(P.EyeSmileLeft,Math.max(0,p.smile))
        set(P.EyeSmileRight,Math.max(0,p.smile))
        set(P.MouthOpen,p.mouth)
        set(P.MouthForm,p.smile)
        set(P.BrowLeftY,p.brow)
        set(P.BrowRightY,p.brow)
        set(P.Breath,p.breath)
        physics.update(now)
        hair.update(now)
        player.renderFrame()
      },
      dispose:() => player.destroy()
    }
  } catch (error) {
    player.destroy()
    throw error
  }
}

async function renderer(container,format,bytes) {
  if (format === 'vrm' || format === 'glb') {
    const { body } = await import('./body.js')
    return body(container,format,bytes)
  }
  const canvas = document.createElement('canvas')
  container.append(canvas)
  if (format === 'iki') return iki(canvas,bytes)
  if (format === 'inx' || format === 'inp') {
    const { nijilive } = await import('./nijilive.js')
    return nijilive(canvas,format,bytes)
  }
  if (format === 'mavatar') {
    const { loadMeshAvatar } = await import('mesh-avatar')
    const avatar = await loadMeshAvatar(canvas,bytes)
    avatar.setAutoIdle(false)
    return {
      draw(p) {
        avatar.setParameters({angleX:p.yaw,angleY:p.pitch,angleZ:p.roll,eyeLOpen:p.left,
          eyeROpen:p.right,browAngle:p.brow,eyeSmile:Math.max(0,p.smile),mouthOpen:p.mouth},1)
        avatar.setVoiceLevel(p.mouth)
      },
      dispose:() => avatar.destroy()
    }
  }
  if (format === 'psd') {
    const { loadAvatar } = await import('still2rig-psd-runtime')
    const avatar = await loadAvatar(canvas,bytes)
    return {
      draw(p) {
        avatar.setTrackingInput({angleX:p.yaw/30,angleY:p.pitch/30,angleZ:p.roll/30,
          eyeOpenL:p.left,eyeOpenR:p.right,brow:p.brow,mouthOpen:p.mouth,mouthForm:p.smile},1)
        avatar.setVoiceMouth(p.mouth)
      },
      dispose:() => avatar.dispose()
    }
  }
  throw new Error('非対応の形式です。')
}

export function createStage(host, report) {
  let active, scene, revision, pending, serial = 0
  const caption = host.querySelector('p')
  const viewport = host.querySelector('.viewport')

  async function prepare(format,bytes) {
    const node = document.createElement('div')
    node.className = 'puppet'
    node.style.visibility = 'hidden'
    viewport.append(node)
    let engine
    try {
      engine = await renderer(node,format,bytes)
      engine.draw(samplePose(scene, Date.now()/1000), performance.now())
    } catch (error) {
      engine?.dispose()
      node.remove()
      throw error
    }
    return {node,engine,bytes,format,close() { engine.dispose(); node.remove() }}
  }

  async function replace(model, ticket, retry = true) {
    let next
    if (model && model.id === active?.id && active.failed) {
      next = await prepare(active.format,active.bytes)
      next.recovered = true
    } else if (pending && pending.format === model?.format) {
      next = pending
      pending = null
    } else if (model) {
      try {
        const response = await fetch('/avatar/' + model.id)
        if (!response.ok) throw new Error('モデルを再取得できません。')
        next = await prepare(model.format,await response.arrayBuffer())
      } catch (error) {
        if (!retry) throw error
        await new Promise(resolve => setTimeout(resolve,500))
        if (serial === ticket) return replace(model,ticket,false)
        return
      }
    } else {
      next = await prepare('iki',await rigLayers())
    }
    if (serial !== ticket) return next.close()
    active?.close()
    active = next
    active.id = revision
    next.node.style.visibility = ''
    host.dataset.avatar = model?.format ?? 'kohaku'
    host.setAttribute('aria-busy','false')
  }

  function load(model) {
    host.setAttribute('aria-busy','true')
    const ticket = ++serial
    replace(model,ticket).catch(error => {
      if (serial !== ticket) return
      host.setAttribute('aria-busy','false')
      report(error.message)
    })
  }

  function frame(time) {
    requestAnimationFrame(frame)
    if (!active || active.failed) return
    try {
      active.engine.draw(samplePose(scene,Date.now()/1000),time)
    } catch (error) {
      active.failed = true
      if (active.id && active.id === revision && !active.recovered) load(scene.model)
      else report(error.message)
    }
  }
  requestAnimationFrame(frame)

  return {
    update(snapshot) {
      scene = snapshot
      caption.textContent = scene.caption
      viewport.style.setProperty('--zoom',scene.zoom)
      const id = snapshot.model?.id ?? null
      if (revision === id) return
      revision = id
      load(snapshot.model)
    },
    async prepare(format,bytes) {
      pending = await prepare(format,bytes)
      return pending.engine.notice
    },
    disconnect() {
      serial++
      scene = {...scene,gesture:null,level:0,pose:null,caption:''}
      caption.textContent = ''
      revision = active?.failed ? undefined : active?.id
      host.setAttribute('aria-busy','false')
    },
    discard() {
      pending?.close()
      pending = null
    },
    current:() => active
  }
}
