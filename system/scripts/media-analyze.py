"""Separate a local clip and estimate editable notes. No firmware or source scripts are executed."""
import argparse
import json
from pathlib import Path


def notes_for(path, percussion=False):
    """Estimate onset hits or one pitched voice per frame; polyphonic harmony is deliberately not claimed."""
    import librosa
    import numpy as np
    y, sr = librosa.load(path, sr=16000, mono=True)
    if not len(y) or np.max(np.abs(y)) < 1e-5:
        return []
    if percussion:
        times = librosa.onset.onset_detect(y=y, sr=sr, hop_length=256, units='time')
        return [{'atMs': round(float(t)*1000), 'durationMs': 100, 'note': 36,
                 'velocity': 64, 'confidence': 0.4} for t in times[:20000]]
    f0, voiced, probabilities = librosa.pyin(y, sr=sr, fmin=40, fmax=1200,
                                           frame_length=2048, hop_length=512)
    pitches = np.where(voiced & np.isfinite(f0), np.rint(librosa.hz_to_midi(np.nan_to_num(f0, nan=40))), -1).astype(int)
    notes, start, previous = [], 0, -1
    for index, pitch in enumerate(np.append(pitches, -1)):
        if pitch == previous:
            continue
        if previous >= 0 and index-start >= 3:
            notes.append({'atMs': round(start*512/sr*1000), 'durationMs': round((index-start)*512/sr*1000),
                          'note': int(np.clip(previous, 0, 127)), 'velocity': 64,
                          'confidence': round(float(np.mean(probabilities[start:index])), 3)})
        start, previous = index, pitch
    return notes[:20000]


def main():
    """Read one bounded clip, run the locally cached Demucs model, and write stem WAVs plus note evidence."""
    parser = argparse.ArgumentParser()
    parser.add_argument('input')
    parser.add_argument('output')
    parser.add_argument('--model-dir', required=True)
    args = parser.parse_args()
    import torch
    import soundfile as sf
    from demucs.pretrained import get_model
    from demucs.apply import apply_model
    torch.set_num_threads(4)
    model = get_model('955717e8', repo=Path(args.model_dir)).cpu().eval()
    samples, sr = sf.read(args.input, dtype='float32', always_2d=True)
    if sr != model.samplerate:
        raise ValueError('Input must be 44100 Hz PCM')
    if len(samples) > sr*600:
        raise ValueError('Clip exceeds ten minutes')
    mix = torch.from_numpy(samples.T.copy())
    if mix.shape[0] == 1:
        mix = mix.repeat(2, 1)
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std().clamp_min(1e-8)
    with torch.no_grad():
        sources = apply_model(model, ((mix-mean)/std)[None], device='cpu', shifts=0, split=True,
                              overlap=0.25, progress=True, num_workers=0)[0]*std + mean
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    tracks = []
    for index, name in enumerate(model.sources):
        path = out / (name+'.wav')
        sf.write(path, sources[index].T.numpy(), sr, subtype='PCM_16')
        tracks.append({'id': name, 'name': name.title(), 'sample': path.name, 'mode': 'hybrid',
                       'channel': 10 if name == 'drums' else index+1, 'program': None,
                       'notes': notes_for(path, name == 'drums'),
                       'noteMethod': 'onset estimates; drum class unverified' if name == 'drums' else 'monophonic pYIN estimate; chords require manual editing'})
    result = {'tracks': tracks, 'durationMs': round(len(samples)/sr*1000),
              'method': 'Demucs htdemucs, local CPU; stem leakage possible. Note estimates require review.',
              'firmwareMapping': 'MIDI channels/programs require confirmation against the selected firmware. Sample transfer requires a firmware-specific loader.'}
    (out/'analysis.json').write_text(json.dumps(result, indent=2), encoding='utf8')


if __name__ == '__main__':
    main()
