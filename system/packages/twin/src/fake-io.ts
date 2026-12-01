/**
 * Test double for the hardware tier's HardwareIo: a loopback "device".
 */
import type { HardwareIo, HardwareOpenOptions } from './device.ts';

/** A loopback "device": every note-on it is sent makes it emit a burst of audio and echo the message back. */
export class FakeIo implements HardwareIo {
  opened: HardwareOpenOptions | null = null;
  closed = 0;
  sent: number[][] = [];
  private audio: ((interleaved: Float32Array, frames: number) => void)[] = [];
  private midi: ((bytes: Uint8Array, timeMs: number) => void)[] = [];
  async listInputs() {
    return [
      { id: 'a1', kind: 'audio-input' as const, label: 'FM-1 Audio', isFm1: true }, { id: 'mi', kind: 'midi-in' as const, label: 'FM-1 MIDI', isFm1: true },
      { id: 'mo', kind: 'midi-out' as const, label: 'FM-1 MIDI', isFm1: true }, { id: 'a2', kind: 'audio-input' as const, label: 'Webcam mic', isFm1: false },
    ];
  }
  async open(options: HardwareOpenOptions) {
    if (options.audioInputId === 'missing') throw Object.assign(new Error('audio input "missing" not found'), { code: 'device_not_found' });
    this.opened = options;
    return { sampleRate: 48000, channels: 2, label: 'FM-1 (fake)', audio: true, midiIn: true, midiOut: true };
  }
  onAudio(l: (interleaved: Float32Array, frames: number) => void) { this.audio.push(l); return () => { this.audio = this.audio.filter((x) => x !== l); }; }
  onMidi(l: (bytes: Uint8Array, timeMs: number) => void) { this.midi.push(l); return () => { this.midi = this.midi.filter((x) => x !== l); }; }
  sendMidi(bytes: ArrayLike<number>) {
    const b = Array.from(bytes as ArrayLike<number>);
    this.sent.push(b);
    if ((b[0]! & 0xf0) === 0x90) this.emit(480, 0.5);
    for (const l of this.midi) l(Uint8Array.from(b), Date.now());
  }
  emit(frames: number, level: number) {
    const buf = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) { buf[2 * i] = level * Math.sin(i * 0.2); buf[2 * i + 1] = -buf[2 * i]!; }
    for (const l of this.audio) l(buf, frames);
  }
  async close() { this.closed++; }
}
