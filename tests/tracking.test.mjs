import assert from 'node:assert/strict'
import test from 'node:test'
import { toBuffer } from 'osc-min'
import { VRMExpression, VRMExpressionManager } from '@pixiv/three-vrm'
import { setBlink } from '../src/body.js'
import { openSeeFace, vmcReceiver } from '../server/tracking.mjs'
import { facePose, samplePose, pose } from '../src/pose.js'

test('VRM supports combined blinks and prefers independent eyelids for winks', () => {
  const manager = new VRMExpressionManager()
  manager.registerExpression(new VRMExpression('blink'))
  setBlink(manager,.25,1)
  assert.equal(manager.getValue('blink'),.75)
  setBlink(manager,1,1)
  assert.equal(manager.getValue('blink'),0)
  for (const key of ['blinkLeft','blinkRight']) manager.registerExpression(new VRMExpression(key))
  setBlink(manager,0,.75)
  assert.equal(manager.getValue('blinkLeft'),1)
  assert.equal(manager.getValue('blinkRight'),.25)
  assert.equal(manager.getValue('blink'),0)
})

test('OpenSeeFace skips a lost face and decodes a second complete record', () => {
  const packet = Buffer.alloc(1785 * 2)
  const p = packet.subarray(1785)
  p.writeUInt8(1, 28)
  for (const [at, value] of [[20,.25],[24,1],[49,175],[53,16],[57,85],[1777,.5]])
    p.writeFloatLE(value, at)
  assert.deepEqual(openSeeFace(packet), { yaw:16, pitch:5, roll:-5, left:1, right:.25, mouth:.5 })
  assert.equal(openSeeFace(packet.subarray(1)), null)
  p.writeFloatLE(NaN, 53)
  assert.equal(openSeeFace(packet), null)
})

test('VMC applies a bundle of expression changes and head orientation', () => {
  const receive = vmcReceiver()
  const blend = (key, value) => ({ address:'/VMC/Ext/Blend/Val', args:[key, value] })
  assert.equal(receive(toBuffer(blend('Blink_L', .75))), null)
  const frame = receive(toBuffer({oscType:'bundle', timetag:[0,1], elements:[
    blend('aa', .625),
    { address:'/VMC/Ext/Bone/Pos', args:['Head',0,0,0,0,Math.sin(.1),0,Math.cos(.1)] },
    { address:'/VMC/Ext/Blend/Apply', args:[] }
  ]}))
  assert.equal(frame.left,.25)
  assert.equal(frame.right,1)
  assert.equal(frame.mouth,.625)
  assert.ok(Math.abs(frame.yaw - 11.46) < .01)
  assert.equal(receive(Buffer.from('bad OSC')), null)
})

test('camera uses eyelid openness and clears missing detections', () => {
  assert.equal(facePose({faceBlendshapes:[]}), null)
  const p = facePose({faceBlendshapes:[{categories:[
    {categoryName:'eyeBlinkLeft',score:.8},
    {categoryName:'jawOpen',score:.45}
  ]}]})
  assert.ok(p.left < .21 && p.right === 1 && p.mouth > .4)
  assert.equal(pose({...p, mouth:Infinity}), null)
  assert.equal(samplePose({expression:'wink', pose:p, level:.9}, 0).left, 0)
  assert.equal(samplePose({expression:'neutral', pose:p, level:.9}, 0).mouth, .9)
})

test('VMC preserves normalized limb rotations across bundles and releases stale bones', () => {
  const receive = vmcReceiver()
  const bone = (name,z,w) => ({address:'/VMC/Ext/Bone/Pos',args:[name,0,0,0,0,0,z,w]})
  const apply = toBuffer({address:'/VMC/Ext/Blend/Apply',args:[]})
  assert.equal(receive(toBuffer(bone('Other',1,1)),10),null)
  assert.equal(receive(toBuffer(bone('Hips',0,0)),10),null)
  const frame = receive(toBuffer({oscType:'bundle',timetag:[0,1],elements:[
    bone('Hips',0,1),bone('LeftUpperArm',1,1),bone('RightHand',-1,1)
  ]}),100)
  assert.ok(Math.abs(frame.bones.leftUpperArm[2] - Math.SQRT1_2)<1e-6)
  assert.deepEqual(receive(apply,250).bones,frame.bones)
  assert.equal(receive(apply,900).bones,undefined)
})
