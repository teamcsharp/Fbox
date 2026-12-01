/**
 * Structural types for the few DOM objects the capture path touches (getUserMedia, Web Audio, Web MIDI).
 * They let the renderer part (`web-io.ts`) be exercised with plain fakes in node tests. Pure: no DOM type is
 * referenced, nothing here exists at run time.
 */

/** `MediaDeviceInfo` as far as capture needs it. */
export interface MediaDeviceInfoLike {
  deviceId: string;
  kind: string;
  label: string;
  groupId?: string;
}

/** `MediaTrackSettings` fields that are recorded in the capture manifest. */
export interface MediaTrackSettingsLike {
  deviceId?: string;
  sampleRate?: number;
  channelCount?: number;
  sampleSize?: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  latency?: number;
}

/** `MediaStreamTrack` (audio). */
export interface MediaTrackLike {
  readonly label?: string;
  readonly readyState?: string;
  onended: ((ev?: unknown) => void) | null;
  getSettings(): MediaTrackSettingsLike;
  stop(): void;
}

/** `MediaStream`. */
export interface MediaStreamLike {
  getAudioTracks(): MediaTrackLike[];
  getTracks(): MediaTrackLike[];
}

/** `navigator.mediaDevices`. */
export interface MediaDevicesLike {
  enumerateDevices(): Promise<MediaDeviceInfoLike[]>;
  getUserMedia(constraints: unknown): Promise<MediaStreamLike>;
  addEventListener?(type: 'devicechange', listener: () => void): void;
  removeEventListener?(type: 'devicechange', listener: () => void): void;
}

/** Any `AudioNode`. */
export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

/** `GainNode`. */
export interface GainNodeLike extends AudioNodeLike {
  gain: { value: number };
}

/** `AudioWorkletNode`. */
export interface AudioWorkletNodeLike extends AudioNodeLike {
  onprocessorerror: ((ev?: unknown) => void) | null;
}

/** `AudioContext` as far as capture needs it. */
export interface AudioContextLike {
  readonly sampleRate: number;
  readonly state: string;
  readonly baseLatency?: number;
  readonly destination: AudioNodeLike;
  audioWorklet: { addModule(url: string): Promise<void> };
  createMediaStreamSource(stream: MediaStreamLike): AudioNodeLike;
  createGain(): GainNodeLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
}

/** Options passed to the `fm1box-capture` worklet node. */
export interface CaptureNodeOptions {
  numberOfInputs: 1;
  numberOfOutputs: 1;
  outputChannelCount: [1];
  channelCount: number;
  channelCountMode: 'explicit';
  channelInterpretation: 'speakers';
  processorOptions: { ring: ArrayBufferLike };
}

/** A Web MIDI port. */
export interface MidiPortLike {
  readonly id: string;
  readonly name?: string | null;
  readonly manufacturer?: string | null;
  readonly state?: string;
  readonly type?: string;
  close?(): Promise<unknown>;
  open?(): Promise<unknown>;
}

/** `MIDIMessageEvent` as far as capture needs it. */
export interface MidiMessageEventLike {
  data: Uint8Array | null;
  timeStamp: number;
}

/** `MIDIInput`. */
export interface MidiInputLike extends MidiPortLike {
  onmidimessage: ((e: MidiMessageEventLike) => void) | null;
}

/** `MIDIOutput`. */
export interface MidiOutputLike extends MidiPortLike {
  send(data: number[] | Uint8Array, timestamp?: number): void;
}

/** A `MIDIInputMap` / `MIDIOutputMap` (ReadonlyMap-like). */
export interface MidiPortMapLike<T> {
  get(id: string): T | undefined;
  forEach(cb: (port: T, id: string) => void): void;
  readonly size: number;
}

/** `MIDIAccess`. */
export interface MidiAccessLike {
  readonly inputs: MidiPortMapLike<MidiInputLike>;
  readonly outputs: MidiPortMapLike<MidiOutputLike>;
  readonly sysexEnabled?: boolean;
  onstatechange: ((e?: { port?: MidiPortLike }) => void) | null;
}
