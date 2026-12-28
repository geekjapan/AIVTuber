import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function obsCollection(url,persona = false) {
  const title = persona ? 'AIVTuber - Persona' : 'AIVTuber'
  const bounds = {x:1920, y:1080}
  const inputs = []
  if (persona) inputs.push({
    name:'Persona Engine', id:'spout_capture', settings:{spoutsenders:'Live2D', compositemode:2}
  })
  else inputs.push({
    name:'AIVTuber voice',id:'browser_source',mixers:1,monitoring_type:0,settings:{
      url:url+'/audio',width:32,height:32,is_local_file:false,shutdown:true,reroute_audio:true
    }
  })
  inputs.push({
    name:persona ? 'AIVTuber captions' : 'AIVTuber stage',
    id:'browser_source', settings:{
      url:url+'/stage'+(persona ? '?captions' : ''),
      width:bounds.x, height:bounds.y, is_local_file:false, shutdown:true, reroute_audio:false
    }
  })
  const items = inputs.map((source,i) => {
    source.uuid = crypto.randomUUID()
    return {name:source.name,source_uuid:source.uuid,id:i+1,visible:true,align:5,
      pos:{x:0,y:0},scale:{x:1,y:1},bounds_type:2,bounds}
  })
  const scene = {name:title, uuid:crypto.randomUUID(), id:'scene', settings:{items,id_counter:items.length}}
  return {name:title, version:2, resolution:bounds, current_scene:title, current_program_scene:title,
    scene_order:[{name:title}], sources:[...inputs,scene], groups:[], transitions:[]}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
  const persona = process.argv.includes('--persona')
  const path = persona ? 'local/AIVTuber-Persona.json' : 'local/AIVTuber.json'
  const collection = obsCollection('http://127.0.0.1:'+port,persona)
  mkdirSync('local',{recursive:true})
  writeFileSync(path,JSON.stringify(collection,null,2)+'\n',{flag:'wx'})
  console.log('OBS Studio → シーンコレクション → インポート → ' + path)
}
