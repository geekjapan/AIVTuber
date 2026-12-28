import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { fetchModel, urlOf } from 'chibi-runtime'

const base = new URL('../local/chibi/',import.meta.url)
const files = ['chibi-tts','chibi-yomi','chibi-yomi:words']
export const chibiVoices = ['mio','yamato']

export async function hasChibi() {
  try {
    for (const name of files) await fetchModel(name,{base})
    return true
  } catch {
    return false
  }
}

async function install() {
  for (const name of files) {
    try {
      await fetchModel(name,{base})
      continue
    } catch {
      const bytes = await fetchModel(name)
      const path = fileURLToPath(urlOf(name,{base}))
      await mkdir(dirname(path),{recursive:true})
      const tmp = path+'.'+crypto.randomUUID()
      try {
        await writeFile(tmp,bytes,{flag:'wx'})
        await rename(tmp,path)
      } finally {
        await rm(tmp,{force:true})
      }
    }
  }
  console.log('mio と yamato を使えます。')
}

function wave({audio,sampleRate}) {
  if (sampleRate !== 24000 || !audio.length || audio.length > 180*sampleRate)
    throw new Error('音声の長さを確認してください。')
  const wav = Buffer.alloc(44+audio.length*2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(sampleRate,24)
  wav.writeUInt32LE(sampleRate*2,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(audio.length*2,40)
  for (const [i,sample] of audio.entries()) wav.writeInt16LE(Math.round(sample*32767),44+i*2)
  return wav
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const voice = process.argv[2]
  try {
    if (voice === 'install') await install()
    else if (chibiVoices.includes(voice)) {
      const {load} = await import('chibi-runtime/tts')
      const speaker = await load('chibi-tts',{base})
      process.stdout.write(wave(speaker.speak(await text(process.stdin),{voice})))
    } else throw new Error()
  } catch {
    console.error(voice === 'install' ? '音声モデルを取得できません。接続先と local/chibi を確認してください。' :
      'chibi-tts で読み上げられません。日本語の文章とモデルを確認してください。')
    process.exitCode = 1
  }
}
