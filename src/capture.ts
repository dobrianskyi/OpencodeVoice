/**
 * Microphone capture in the window, for systems without PipeWire (macOS).
 *
 * Web Audio resamples the microphone to 16 kHz mono; the samples go to main as
 * 16-bit little-endian PCM, the format `pw-record` writes on Linux. macOS asks
 * once for microphone access for OpenCode.
 */
export const RATE = 16000

export interface Capture {
  /** Stops recording and returns base64 PCM (s16le, 16 kHz, mono). */
  stop(): Promise<string>
  /** Stops recording and drops the audio. */
  cancel(): void
}

export async function startCapture(limitSeconds: number, onLimit: () => void): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  const context = new AudioContext({ sampleRate: RATE })
  const source = context.createMediaStreamSource(stream)
  // ScriptProcessorNode is deprecated but needs no module URL, which the app's CSP may block for workers.
  const processor = context.createScriptProcessor(4096, 1, 1)
  const mute = context.createGain()
  mute.gain.value = 0
  const chunks: Float32Array[] = []
  let length = 0
  const limit = limitSeconds * RATE
  processor.onaudioprocess = (event) => {
    if (length >= limit) return
    const samples = event.inputBuffer.getChannelData(0).slice(0, limit - length)
    chunks.push(samples)
    length += samples.length
    if (length >= limit) onLimit()
  }
  source.connect(processor)
  processor.connect(mute)
  mute.connect(context.destination)
  if (context.state === "suspended") await context.resume()

  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    processor.onaudioprocess = null
    source.disconnect()
    processor.disconnect()
    mute.disconnect()
    for (const track of stream.getTracks()) track.stop()
    void context.close()
  }

  return {
    async stop() {
      close()
      return base64(pcm16(chunks, length))
    },
    cancel: close,
  }
}

/** Float samples in [-1, 1] to 16-bit little-endian PCM. */
export function pcm16(chunks: readonly Float32Array[], length: number): Uint8Array {
  const out = new DataView(new ArrayBuffer(length * 2))
  let offset = 0
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const clamped = Math.max(-1, Math.min(1, sample))
      out.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
      offset += 2
    }
  }
  return new Uint8Array(out.buffer)
}

function base64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
