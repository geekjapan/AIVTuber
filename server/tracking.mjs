import { createSocket } from 'node:dgram'
import { VRMHumanBoneName } from '@pixiv/three-vrm'
import { fromBuffer } from 'osc-min'
import { neutral, pose } from '../src/pose.js'

export const ports = { osf:11573, vmc:39539 }
const wrap = a => a - 360 * Math.round(a / 360)

export function openSeeFace(data) {
  if (data.length % 1785) return null
  for (let offset = 0; offset < data.length; offset += 1785) {
    if (!data[offset + 28]) continue
    const read = index => data.readFloatLE(offset + index)
    return pose({
      right:read(20), left:read(24), mouth:read(1777),
      yaw:read(53), pitch:wrap(-read(49) - 180), roll:wrap(read(57) - 90)
    })
  }
  return null
}

export function vmcReceiver() {
  const face = {...neutral}
  const joints = new Map()
  let vowels = {}
  function read(packet,now) {
    if (packet.oscType === 'bundle') {
      let updated = false
      for (const child of packet.elements) updated = read(child,now) || updated
      return updated
    }
    const args = packet.args.map(arg => arg.value)
    const [name, value] = args
    if (packet.address === '/VMC/Ext/Blend/Val' && typeof name === 'string' && Number.isFinite(value)) {
      const key = name.toLowerCase().replaceAll('_','')
      if (key === 'blink' || key === 'blinkleft' || key === 'blinkl') face.left = 1 - value
      if (key === 'blink' || key === 'blinkright' || key === 'blinkr') face.right = 1 - value
      if (['a','aa','e','ee','i','ih','o','oh','u','ou','jawopen'].includes(key)) vowels[key] = value
    }
    if (packet.address === '/VMC/Ext/Blend/Apply') {
      face.mouth = Math.max(0,...Object.values(vowels))
      vowels = {}
      return true
    }
    if (packet.address === '/VMC/Ext/Bone/Pos' && typeof name === 'string' && Object.hasOwn(VRMHumanBoneName,name)) {
      const q = args.slice(4)
      if (q.length !== 4 || !q.every(Number.isFinite)) return false
      const norm = Math.hypot(...q)
      if (norm < .0001) return false
      const rotation = q.map(v => v/norm)
      if (name !== 'Head') {
        joints.set(VRMHumanBoneName[name],{rotation,now})
        return true
      }
      const [x,y,z,w] = rotation
      const degrees = 180 / Math.PI
      face.yaw = Math.atan2(2*(x*z + w*y),1 - 2*(x*x + y*y)) * degrees
      face.pitch = Math.asin(Math.max(-1,Math.min(1,2*(w*x - y*z)))) * degrees
      face.roll = Math.atan2(2*(x*y + w*z),1 - 2*(x*x + z*z)) * degrees
      return true
    }
    return false
  }
  return (data,now = performance.now()) => {
    try {
      if (!read(fromBuffer(data),now)) return null
    } catch { return null }
    const frame = pose(face)
    const bones = {}
    for (const [name,joint] of joints) {
      if (now - joint.now >= 750) joints.delete(name)
      else bones[name] = joint.rotation
    }
    if (joints.size) frame.bones = bones
    return frame
  }
}

export function listenTracker(source, onPose, onError) {
  const socket = createSocket('udp4')
  const decode = source === 'vmc' ? vmcReceiver() : openSeeFace
  socket.on('error', onError)
  let latest, timer
  socket.on('message', data => {
    const frame = decode(data)
    if (!frame) return
    if (source !== 'vmc') return onPose(frame)
    latest = frame
    timer ??= setTimeout(() => {
      timer = null
      onPose(latest)
    },16)
  })
  socket.once('close',() => clearTimeout(timer))
  socket.bind(ports[source], '127.0.0.1')
  return socket
}
