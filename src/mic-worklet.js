class MicInput extends AudioWorkletProcessor {
  samples = new Float32Array(1024)
  offset = 0
  process(inputs) {
    const channel = inputs[0][0]
    if (channel) {
      this.samples.set(channel,this.offset)
      this.offset += channel.length
      if (this.offset >= this.samples.length) {
        this.port.postMessage(this.samples)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('mic-input',MicInput)
