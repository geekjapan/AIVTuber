import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const radians = Math.PI/180

export function setBlink(expression,left,right) {
  if (expression.getExpression('blink') && !(expression.getExpression('blinkLeft') && expression.getExpression('blinkRight'))) {
    expression.setValue('blink',1-Math.min(left,right))
  } else {
    expression.setValue('blinkLeft',1-left)
    expression.setValue('blinkRight',1-right)
  }
}

function checkContainer(bytes,format) {
  const header = new DataView(bytes)
  if (bytes.byteLength < 20 || header.getUint32(0,true) !== 0x46546c67 ||
      header.getUint32(4,true) !== 2 || header.getUint32(8,true) !== bytes.byteLength ||
      header.getUint32(16,true) !== 0x4e4f534a) throw new Error('GLB 2.0 のヘッダーが不正です。')
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,header.getUint32(12,true))))
  const vrm = json.extensions?.VRM || json.extensions?.VRMC_vrm
  if (Boolean(vrm) !== (format === 'vrm')) throw new Error('VRM と TalkingHead 用 GLB の形式を確認してください。')
  for (const item of [...(json.buffers ?? []),...(json.images ?? [])]) {
    if (item.uri && !item.uri.startsWith('data:')) throw new Error('テクスチャとバッファをファイル内に埋め込んでください。')
  }
}

export async function body(container,format,bytes) {
  checkContainer(bytes,format)
  if (format === 'glb') {
    const {TalkingHead} = await import('@met4citizen/talkinghead')
    const head = new TalkingHead(container,{cameraView:'upper',lipsyncModules:[],cameraRotateEnable:false,
      avatarIdleHeadMove:0, avatarIdleEyeContact:1, modelFPS:30})
    const url = URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'}))
    try { await head.showAvatar({url}) }
    catch (error) { head.dispose(); throw error }
    finally { URL.revokeObjectURL(url) }
    return {
      draw(p) {
        head.setValue('headRotateX',-p.pitch*radians)
        head.setValue('headRotateY',p.yaw*radians)
        head.setValue('headRotateZ',p.roll*radians)
        head.setValue('eyeBlinkLeft',1-p.left)
        head.setValue('eyeBlinkRight',1-p.right)
        head.setValue('viseme_aa',p.mouth)
        head.setValue('mouthSmileLeft',Math.max(p.smile,0))
        head.setValue('mouthSmileRight',Math.max(p.smile,0))
      },
      dispose:() => head.dispose()
    }
  }
  const { VRMLoaderPlugin, VRMUtils } = await import('@pixiv/three-vrm')
  const loader = new GLTFLoader().register(parser => new VRMLoaderPlugin(parser))
  const gltf = await loader.parseAsync(bytes,'')
  const vrm = gltf.userData.vrm
  if (!vrm) throw new Error('VRM のボーン情報がありません。')
  VRMUtils.rotateVRM0(vrm)
  const head = vrm.humanoid.getNormalizedBoneNode('head')
  const scene = new THREE.Scene()
  const key = new THREE.DirectionalLight(0xfff5ec,2.1)
  key.position.set(-1,2,3)
  scene.add(vrm.scene, new THREE.HemisphereLight(0xffffff,0xe2ddff,2), key)
  let lastBones
  function rest() {
    vrm.humanoid.resetNormalizedPose()
    vrm.humanoid.getNormalizedBoneNode('leftUpperArm').rotation.z = -1.18
    vrm.humanoid.getNormalizedBoneNode('rightUpperArm').rotation.z = 1.18
  }
  rest()
  vrm.update(0)
  const bounds = new THREE.Box3().setFromObject(vrm.scene)
  const camera = new THREE.PerspectiveCamera(28,1,.01,100)
  const height = bounds.max.y - bounds.min.y
  camera.position.x = head.getWorldPosition(new THREE.Vector3()).x
  const renderer = new THREE.WebGLRenderer({alpha:true,antialias:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  container.append(renderer.domElement)
  let previous = 0
  function frameBody() {
    const full = Boolean(lastBones?.hips)
    camera.position.y = bounds.max.y - height*(full ? .5 : .31)
    const span = full ? .56 : .37
    camera.position.z = bounds.max.z + height * Math.max(span,(full ? .55 : .27)/camera.aspect) / Math.tan(camera.fov*radians/2)
    camera.updateProjectionMatrix()
  }
  const resize = new ResizeObserver(() => {
    const {clientWidth:w,clientHeight:h} = container
    if (!(w && h)) return
    camera.aspect = w/h
    frameBody()
    renderer.setSize(w,h,false)
  })
  resize.observe(container)
  return {
    draw(p,now) {
      if (p.bones !== lastBones) {
        rest()
        const axis = vrm.meta.metaVersion === '0' ? -1 : 1
        for (const [name,[x,y,z,w]] of Object.entries(p.bones ?? {})) {
          vrm.humanoid.getNormalizedBoneNode(name)?.quaternion.set(axis*x,-y,-axis*z,w)
        }
        const reframe = Boolean(lastBones?.hips) !== Boolean(p.bones?.hips)
        lastBones = p.bones
        if (reframe) frameBody()
      }
      head.rotation.set(-p.pitch*radians,p.yaw*radians,p.roll*radians,'YXZ')
      const expression = vrm.expressionManager
      expression?.setValue('aa',p.mouth)
      if (expression) setBlink(expression,p.left,p.right)
      expression?.setValue('happy',Math.max(0,p.smile))
      expression?.setValue('sad',Math.max(0,-p.smile))
      vrm.update(Math.min(.05,(now-previous)/1000))
      previous = now
      renderer.render(scene,camera)
    },
    dispose() {
      resize.disconnect()
      VRMUtils.deepDispose(vrm.scene)
      renderer.dispose()
    }
  }
}
