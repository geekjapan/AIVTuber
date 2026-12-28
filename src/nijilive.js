import create from '../vendor/nicxlive/nicxlive.js'
import wasm from '../vendor/nicxlive/nicxlive.wasm?url'
import { createNicxWasmBindings, createNicxWasmCodec, initWebGLBackend,
  renderCommands } from '../vendor/nicxlive/webgl_backend.js'
import { clamp } from './pose.js'

function inspect(bytes) {
  const view = new DataView(bytes)
  const text = (offset,size) => new TextDecoder().decode(new Uint8Array(bytes,offset,size))
  const invalid = () => { throw new Error('nijilive 用の INX または INP を確認してください。') }
  if (bytes.byteLength < 24 || text(0,8) !== 'TRNSRTS\0') invalid()
  const length = view.getUint32(8)
  let offset = 12+length
  if (offset+12 > bytes.byteLength || text(offset,8) !== 'TEX_SECT') invalid()
  const count = view.getUint32(offset+8)
  if (!count || count > 512) invalid()
  offset += 12
  let pixels = 0, largest = 0
  for (let i = 0; i < count; i++) {
    if (offset+5 > bytes.byteLength) invalid()
    const size = view.getUint32(offset)
    const type = view.getUint8(offset+4)
    offset += 5
    if (offset+size > bytes.byteLength) invalid()
    if (!size) continue
    let w, h
    if (type === 0 && size >= 33 && view.getUint32(offset) === 0x89504e47 &&
        view.getUint32(offset+4) === 0x0d0a1a0a && view.getUint32(offset+8) === 13 && text(offset+12,4) === 'IHDR') {
      w = view.getUint32(offset+16)
      h = view.getUint32(offset+20)
    } else if (type === 1 && size >= 18 && view.getUint8(offset+1) === 0) {
      const kind = view.getUint8(offset+2), bits = view.getUint8(offset+16)
      const rgb = [2,10].includes(kind) && [16,24,32].includes(bits)
      const gray = [3,11].includes(kind) && [8,16].includes(bits)
      if (!rgb && !gray) invalid()
      w = view.getUint16(offset+12,true)
      h = view.getUint16(offset+14,true)
    } else invalid()
    if (!w || !h) invalid()
    largest = Math.max(largest,w,h)
    pixels += w*h
    if (pixels > 64*1024*1024) throw new Error('モデルのテクスチャが大きすぎます。')
    offset += size
  }
  let model
  try {
    model = JSON.parse(text(12,length))
  } catch {
    invalid()
  }
  function validate(node,depth) {
    if (!node || depth > 128) invalid()
    const points = node.mesh?.verts ?? []
    if (!Array.isArray(points) || points.length%2 || !points.every(Number.isFinite)) invalid()
    if (node.children && !Array.isArray(node.children)) invalid()
    for (const child of node.children ?? []) validate(child,depth+1)
  }
  validate(model?.nodes,0)
  if (!pixels) invalid()
  return largest
}

function boundsOf({commands,buffers}) {
  const vertices = buffers.vertices.data, deform = buffers.deform.data
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const {partPacket:p} of commands) {
    if (!p?.renderable || p.isMask) continue
    const matrix = p.modelMatrix
    for (let i = 0; i < p.vertexCount; i++) {
      const v = p.vertexOffset+i, d = p.deformOffset+i
      const x = vertices[v]-p.origin[0]+deform[d]
      const y = vertices[v+p.vertexAtlasStride]-p.origin[1]+deform[d+p.deformAtlasStride]
      const u = matrix[0]*x+matrix[1]*y+matrix[3]
      const w = matrix[4]*x+matrix[5]*y+matrix[7]
      left = Math.min(left,u)
      right = Math.max(right,u)
      top = Math.min(top,w)
      bottom = Math.max(bottom,w)
    }
  }
  const width = right-left, height = bottom-top
  if (!Number.isFinite(width+height) || !width || !height) throw new Error('モデルの表示範囲を取得できません。')
  return {width,height,x:(left+right)/2,y:(top+bottom)/2}
}

const controls = new Map([
  ['ParamMouthOpenY','mouth'],['ParamEyeLOpen','left'],['ParamEyeROpen','right'],
  ['ParamAngleX','yaw'],['ParamAngleY','pitch'],['ParamAngleZ','roll']
])

function value(param,pose) {
  const key = controls.get(param.name)
  const [min] = param.min, [max] = param.max, [rest] = param.defaults
  if (key === 'mouth' || key === 'left' || key === 'right')
    return min+clamp(pose[key])*(max-min)
  const amount = clamp(pose[key]/30,-1,1)
  return rest+amount*(amount < 0 ? rest-min : max-rest)
}

export async function nijilive(canvas,format,bytes) {
  const largest = inspect(bytes)
  // A replacement is prepared while the old puppet still draws. Termination affects the whole WASM instance.
  const m = await create({noInitialRun:true,locateFile:() => wasm})
  const codec = createNicxWasmCodec(m)
  const api = createNicxWasmBindings(codec)
  const layout = codec.layout
  const allocate = codec.getMalloc()
  const read = ptr => m.HEAPU32[ptr/4]
  const check = status => {
    if (status !== layout.Ok) throw new Error('nijilive でモデルを描画できません。')
  }
  const gl = initWebGLBackend(canvas)
  const callbacks = gl.callbacks
  let renderer, puppet
  function dispose() {
    try {
      if (puppet) api.fnUnloadPuppet(renderer,puppet)
      if (renderer) api.fnDestroyRenderer(renderer)
      api.fnRtTerm()
    } finally {
      gl.backend.dispose()
      gl.gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
  try {
    api.fnRtInit()
    if (largest > gl.gl.getParameter(gl.gl.MAX_TEXTURE_SIZE))
      throw new Error('この端末のテクスチャサイズ上限を超えています。')
    const schema = allocate(layout.SizeWasmLayout)
    check(api.fnGetWasmLayout(schema))
    codec.applyWasmLayout(schema)
    api.free(schema)
    const out = allocate(layout.OutPtr)
    const resources = allocate(layout.UnityResourceCallbacks)
    const config = allocate(layout.UnityRendererConfig)
    const createTexture = m.addFunction((w,h,ch,mip,fmt,rt,st) =>
      callbacks.createTexture(w,h,ch,mip,fmt,!!rt,!!st),'iiiiiiiii')
    const updateTexture = m.addFunction((id,data,size,w,h,ch) => {
      const pixels = m.HEAPU8.subarray(data,data+size)
      if (ch > 2) return callbacks.updateTexture(id,pixels,size,w,h,ch)
      if (!ch || pixels.length !== w*h*ch) throw new Error('画像データを読み込めません。')
      const rgba = new Uint8Array(w*h*4)
      for (let i = 0, j = 0; i < size; i += ch, j += 4) {
        rgba[j] = rgba[j+1] = rgba[j+2] = pixels[i]
        rgba[j+3] = ch === 2 ? pixels[i+1] : 255
      }
      callbacks.updateTexture(id,rgba,rgba.length,w,h,4)
    },'viiiiiii')
    const releaseTexture = m.addFunction(id => callbacks.releaseTexture(id),'vii')
    m.HEAPU32.set([0,createTexture,updateTexture,releaseTexture],resources/4)
    m.HEAP32.set([canvas.width,canvas.height],config/4)
    check(api.fnCreateRenderer(config,resources,out))
    renderer = read(out)
    const filename = 'model.'+format
    m.FS_createDataFile('/',filename,new Uint8Array(bytes),true,false)
    const path = codec.writeCString('/'+filename)
    check(api.fnLoadPuppet(renderer,path,out))
    puppet = read(out)
    m.FS_unlink('/'+filename)
    api.free(path)

    check(api.fnGetParameters(puppet,0,0,out))
    const count = read(out)
    const params = []
    if (count) {
      const list = allocate(count*layout.SizeNjgParameterInfo)
      check(api.fnGetParameters(puppet,list,count,out))
      for (let i = 0; i < count; i++) {
        const param = codec.decodeParameterInfo(list+i*layout.SizeNjgParameterInfo)
        if (controls.has(param.name) && !param.isVec2) params.push(param)
      }
      api.free(list)
    }
    const updates = allocate(params.length*layout.SizePuppetParameterUpdate)
    const frame = allocate(layout.FrameConfig)
    const queue = allocate(layout.CommandQueueView)
    const snapshot = allocate(layout.SharedBufferSnapshot)
    function tick(dt) {
      check(api.fnBeginFrame(renderer,frame))
      check(api.fnTickPuppet(puppet,dt))
      check(api.fnEmitCommands(renderer,queue))
      check(api.fnGetSharedBuffers(renderer,snapshot))
      const commands = codec.decodeCommands(read(queue),read(queue+4))
      if (!commands.length) throw new Error('描画できるパーツがありません。')
      return {commands,buffers:codec.decodeSnapshot(snapshot)}
    }
    m.HEAP32.set([canvas.width,canvas.height],frame/4)
    const bounds = boundsOf(tick(0))
    let previous, width, height
    function draw(pose,now) {
      if (gl.gl.isContextLost()) throw new Error('描画が中断されました。画面を再読み込みしてください。')
      const ratio = Math.min(devicePixelRatio,2)
      const w = Math.max(1,Math.round(canvas.clientWidth*ratio))
      const h = Math.max(1,Math.round(canvas.clientHeight*ratio))
      if (w !== width || h !== height) {
        width = gl.drawableW = canvas.width = w
        height = gl.drawableH = canvas.height = h
        m.HEAP32.set([w,h],frame/4)
        const scale = Math.min(w/bounds.width,h/bounds.height)
        check(api.fnSetPuppetScale(puppet,scale,scale))
        check(api.fnSetPuppetTranslation(puppet,-bounds.x*scale,-bounds.y*scale))
      }
      for (const [i,param] of params.entries()) {
        const ptr = (updates+i*layout.SizePuppetParameterUpdate)/4
        m.HEAPU32[ptr] = param.uuid
        m.HEAPF32[ptr+1] = value(param,pose)
        m.HEAPF32[ptr+2] = param.defaults[1]
      }
      if (params.length) check(api.fnUpdateParameters(puppet,updates,params.length))
      const {commands,buffers} = tick(clamp((now-(previous ?? now))/1000,0,.05))
      previous = now
      renderCommands(gl,buffers,{commands})
    }
    const notice = params.length ? null : '表示のみ · 口、目、顔の対応パラメータがありません。'
    return {draw,dispose,notice}
  } catch (error) {
    dispose()
    throw error
  }
}
