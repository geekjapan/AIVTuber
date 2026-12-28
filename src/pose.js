export const neutral = { yaw:0, pitch:0, roll:0, left:1, right:1, mouth:0 }
export const expressions = ['neutral', 'smile', 'wink', 'surprised', 'sad']
export const sources = ['idle','camera','osf','vmc']
export const formats = ['iki','mavatar','psd','inx','inp','vrm','glb']
export const clamp = (n, min = 0, max = 1) => Math.min(max, Math.max(min, n))

export function pose(input) {
  if (!input || !Object.keys(neutral).every(key => Number.isFinite(input[key]))) return null
  const {yaw, pitch, roll, left, right, mouth} = input
  return {
    yaw:clamp(yaw,-30,30), pitch:clamp(pitch,-30,30), roll:clamp(roll,-30,30),
    left:clamp(left), right:clamp(right), mouth:clamp(mouth)
  }
}

export function facePose(result) {
  const scores = result.faceBlendshapes?.[0]?.categories
  if (!scores) return null
  const shapes = Object.fromEntries(scores.map(({categoryName, score}) => [categoryName, score]))
  const m = result.facialTransformationMatrixes?.[0]?.data
  const degrees = 180 / Math.PI
  return pose({
    yaw:m ? Math.atan2(m[8], m[10]) * degrees : 0,
    pitch:m ? Math.asin(clamp(-m[9],-1,1)) * degrees : 0,
    roll:m ? Math.atan2(m[1],m[5]) * degrees : 0,
    left:1 - (shapes.eyeBlinkLeft ?? 0), right:1 - (shapes.eyeBlinkRight ?? 0),
    mouth:(shapes.jawOpen ?? 0) * 1.5
  })
}

export function samplePose(scene, t) {
  const open = clamp(Math.abs(t % 4.6 - 2) * 14)
  const current = scene.pose ?? {
    yaw: Math.sin(.85 * t) * 5, pitch: 2 * Math.sin(1.7 * t), roll: 3 * Math.sin(1.1 * t),
    left:open, right:open, mouth:0
  }
  const p = {...current, mouth:Math.max(current.mouth, scene.level), smile:0, brow:0,
    breath:(Math.sin(t * 1.8) + 1) / 2}
  let expression = scene.expression
  if (scene.gesture && !scene.pose && expression === 'neutral') {
    const {name,start} = scene.gesture
    const time = t - start
    if (time >= 0 && time < 2) {
      const arc = Math.sin(Math.PI * Math.min(1,time/(name === 'bow' ? 1.6 : 1.1))) ** 2
      if (name === 'tilt') p.roll += arc * 13
      else p.pitch -= arc * (name === 'bow' ? 19 : 11)
      if (name === 'greet' || name === 'bow') expression = 'smile'
    }
  }
  switch (expression) {
    case 'smile': p.smile = 1; p.left *= .58; p.right *= .58; p.brow = .4; break
    case 'wink': p.left = 0; p.roll += 8; p.smile = 1; break
    case 'surprised': p.brow = 1; p.mouth = Math.max(p.mouth,.65); p.pitch += 5; break
    case 'sad': p.brow = -.7; p.pitch -= 7; p.smile = -.95; break
  }
  return p
}
