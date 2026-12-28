import { EditorDocument, createLayerSetMeasurer, generateIkiFromLayerSet, packAtlas,
  parseLayerRoles, partIdsOfRole, uvRectFor } from '@ikijs/editor'
import artwork from './kohaku.svg?raw'

function demoLayers() {
  const svg = new DOMParser().parseFromString(artwork,'image/svg+xml').documentElement
  const defs = svg.querySelector('defs').outerHTML
  const layers = Array.from(svg.children).filter(el => el.id)
  return layers.map(layer => {
    const source = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="960" stroke-linejoin="round" stroke-linecap="round">${defs}${layer.outerHTML}</svg>`
    return new File([source],layer.id+'.png',{type:'image/svg+xml'})
  })
}

async function decode(file) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function rigLayers(files = demoLayers()) {
  if (files.length > 40) throw new Error('レイヤーは40枚までです。')
  const roles = parseLayerRoles(files.map(file => file.name))
  const scratch = document.createElement('canvas')
  const ctx = scratch.getContext('2d',{willReadFrequently:true})
  let measure
  const crops = new Map()
  for (const {role,fileName} of roles) {
    const image = await decode(files.find(file => file.name === fileName))
    const {width,height} = image
    if (!measure) {
      if (width > 4096 || height > 4096 || width*height*files.length > 96e6)
        throw new Error('画像は1辺4096px、全レイヤー合計9600万画素までです。')
      scratch.width = width
      scratch.height = height
      measure = createLayerSetMeasurer({width,height})
    }
    if (width !== scratch.width || height !== scratch.height) throw new Error('画像サイズを揃えてください。')
    ctx.clearRect(0,0,width,height)
    ctx.drawImage(image,0,0)
    const layer = measure.add({role,fileName,rgba:ctx.getImageData(0,0,width,height).data})
    if (!layer) throw new Error(fileName + ' は透明です。')
    const {x,y,w,h} = layer.bbox
    const crop = document.createElement('canvas')
    crop.width = w
    crop.height = h
    crop.getContext('2d').drawImage(scratch,x,y,w,h,0,0,w,h)
    for (const id of partIdsOfRole(role)) crops.set(id,crop)
  }
  const {layers,turnOptions} = measure.finish()
  const model = generateIkiFromLayerSet(layers,{width:scratch.width,height:scratch.height},turnOptions)
  const doc = new EditorDocument(model)
  const atlas = packAtlas(Array.from(crops,([id,{width,height}]) => ({id,width,height})))
  scratch.width = atlas.pageWidth
  scratch.height = atlas.pageHeight
  const assignments = atlas.placements.map(part => {
    ctx.drawImage(crops.get(part.id),part.x,part.y)
    return {partId:part.id, uv:uvRectFor(part,{width:scratch.width,height:scratch.height})}
  })
  doc.applyAtlas({textures:[{source:scratch.toDataURL()}],partTextureAssignments:assignments})
  return new TextEncoder().encode(doc.serialize()).buffer
}
