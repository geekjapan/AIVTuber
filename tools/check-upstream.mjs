import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim()
const pins = git('ls-files', '--stage', 'upstream/').split('\n')
assert.equal(pins.length, 22, 'Expected exactly 22 upstream gitlinks')
for (const line of pins) {
  const [mode, sha, stage, path] = line.split(/\s+/)
  assert.equal(mode, '160000')
  assert.equal(stage, '0')
  const url = git('config','-f','.gitmodules','--get',`submodule.${path}.url`)
  assert.match(url, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/)
  assert.equal(git('-C',path,'rev-parse','HEAD'),sha,`Initialize or update ${path}`)
  assert.equal(git('-C',path,'config','remote.origin.url'),url)
  assert.equal(git('-C',path,'status','--porcelain'),'',`Local changes in ${path}`)
  console.log(sha.slice(0, 12), url)
}
const {dependencies,devDependencies} = JSON.parse(readFileSync('package.json'))
for (const path of ['iki/packages/editor','iki/packages/engine','iki/packages/format','mesh-avatar-studio/packages/runtime','still2rig-psd/runtime','airi/packages/server-sdk','airi/packages/server-runtime','TalkingHead']) {
  const {name, version} = JSON.parse(readFileSync(`upstream/${path}/package.json`))
  assert.equal(dependencies[name] ?? devDependencies[name], version, name)
}
console.log(`${pins.length} upstream commits verified.`)
const manifest = new URL('../unity/Packages/manifest.json',import.meta.url)
for (const [id,source] of Object.entries(JSON.parse(readFileSync(manifest)).dependencies)) {
  if (!source.startsWith('file:')) continue
  const pkg = new URL(source.slice(5)+'/package.json',manifest)
  assert.equal(JSON.parse(readFileSync(pkg)).name,id)
}
assert.match(readFileSync('upstream/lilToon/Assets/lilToon/Shader/lts.shader','utf8'),/Shader "lilToon"/)
console.log('Unity local package paths, IDs and shader name verified.')
