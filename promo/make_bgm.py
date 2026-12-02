import wave
import numpy as np
import os

SR = 44100
DURATION = 30.0
N = int(SR * DURATION)
t = np.linspace(0, DURATION, N, endpoint=False)

left = np.zeros(N, dtype=np.float64)
right = np.zeros(N, dtype=np.float64)

def midi_to_freq(m):
    return 440.0 * (2.0 ** ((m - 69) / 12.0))

# Chord progression: Fmaj7 -> G6 -> Am9 -> Em7 (uplifting modern tech / esports launch vibe)
# 120 BPM -> 1 bar = 2.0s
chords = [
    [53, 57, 60, 64, 67],  # Fmaj9
    [55, 59, 62, 67, 71],  # G6
    [57, 60, 64, 67, 71],  # Am7
    [52, 55, 59, 64, 67],  # Em7
]

bar_len = 2.0
num_bars = int(DURATION / bar_len)

# 1. Warm Stereo Pad + Sub Bass
for bar in range(num_bars):
    t0 = bar * bar_len
    t1 = min(DURATION, (bar + 1) * bar_len)
    i0, i1 = int(t0 * SR), int(t1 * SR)
    seg_t = t[i0:i1] - t0
    seg_len = len(seg_t)
    if seg_len <= 0:
        continue

    chord = chords[bar % len(chords)]
    env = np.minimum(1.0, seg_t / 0.25) * np.minimum(1.0, (bar_len - seg_t) / 0.25)

    # Deep sub bass (root - 12)
    f_bass = midi_to_freq(chord[0] - 12)
    bass = (0.20 * np.sin(2 * np.pi * f_bass * seg_t) +
            0.06 * np.sin(2 * np.pi * f_bass * 2 * seg_t)) * env
    left[i0:i1] += bass
    right[i0:i1] += bass

    # Lush detuned stereo pad
    for idx, note in enumerate(chord[1:]):
        f = midi_to_freq(note)
        l_sig = np.sin(2 * np.pi * (f * 0.998) * seg_t + idx)
        r_sig = np.sin(2 * np.pi * (f * 1.002) * seg_t + idx + 0.7)
        amp = 0.042 * env
        left[i0:i1] += amp * l_sig
        right[i0:i1] += amp * r_sig

# 2. Crisp 16th-note Electronic Arpeggio (enters softly at 2.2s, builds energy)
step = 0.125  # 16th note at 120 BPM
arp_pattern = [0, 1, 2, 3, 4, 3, 2, 1]
total_steps = int(DURATION / step)
for s in range(total_steps):
    ts = s * step
    if ts < 2.0 or ts > 28.5:
        continue
    i0 = int(ts * SR)
    dur = min(0.22, DURATION - ts)
    i1 = int((ts + dur) * SR)
    st = t[i0:i1] - ts
    bar = int(ts / bar_len)
    chord = chords[bar % len(chords)]
    note = chord[arp_pattern[s % len(arp_pattern)]] + 12
    f = midi_to_freq(note)
    pluck_env = np.exp(-st * 14.0) * np.minimum(1.0, st / 0.006)
    sig = (0.055 * np.sin(2 * np.pi * f * st) + 0.02 * np.sin(2 * np.pi * f * 2 * st)) * pluck_env
    pan = 0.5 + 0.32 * np.sin(s * 0.6)
    left[i0:i1] += sig * (1.0 - pan * 0.5)
    right[i0:i1] += sig * (0.5 + pan * 0.5)

# 3. Soft four-on-the-floor pulse kick from 5.0s to 26.0s
beat = 0.5
for b in range(int(5.0 / beat), int(26.0 / beat)):
    tb = b * beat
    i0 = int(tb * SR)
    i1 = min(N, int((tb + 0.18) * SR))
    kt = t[i0:i1] - tb
    freq_sweep = 130.0 * np.exp(-kt * 28.0) + 42.0
    phase = 2 * np.pi * np.cumsum(freq_sweep) / SR
    kick = 0.22 * np.sin(phase) * np.exp(-kt * 16.0)
    left[i0:i1] += kick
    right[i0:i1] += kick

# 4. Transition Whooshes / Impacts at scene cuts: 2.2s, 5.0s, 11.5s, 19.0s, 25.0s
rng = np.random.default_rng(42)
for cut in [2.2, 5.0, 11.5, 19.0, 25.0]:
    i0 = max(0, int((cut - 0.35) * SR))
    i1 = min(N, int((cut + 0.55) * SR))
    wt = t[i0:i1] - cut
    noise = rng.standard_normal(len(wt))
    # Simple moving average lowpass
    kernel = np.ones(18) / 18.0
    filt = np.convolve(noise, kernel, mode='same')
    w_env = np.exp(-((wt / 0.18) ** 2)) * 0.10
    sub_boom = 0.18 * np.sin(2 * np.pi * (68.0 * np.exp(-np.maximum(0, wt) * 6.0) + 34.0) * np.maximum(0, wt)) * np.exp(-np.maximum(0, wt) * 5.0) * (wt >= 0)
    left[i0:i1] += filt * w_env + sub_boom
    right[i0:i1] += np.roll(filt, 12) * w_env + sub_boom

# 5. Crystal "Sync Locked!" Chime at t = 16.3s (when the two streams align!)
chime_time = 16.3
for idx, note in enumerate([72, 76, 79, 84]):  # C5 E5 G5 C6 sparkle
    tc = chime_time + idx * 0.055
    i0 = int(tc * SR)
    i1 = min(N, int((tc + 1.2) * SR))
    ct = t[i0:i1] - tc
    f = midi_to_freq(note)
    c_sig = (0.11 * np.sin(2 * np.pi * f * ct) + 0.04 * np.sin(2 * np.pi * f * 2.0 * ct)) * np.exp(-ct * 4.2)
    left[i0:i1] += c_sig * (0.8 if idx % 2 == 0 else 0.5)
    right[i0:i1] += c_sig * (0.5 if idx % 2 == 0 else 0.8)

# Master fade-in (0.6s) and fade-out (2.2s) + soft limiter
fade_in = np.minimum(1.0, t / 0.6)
fade_out = np.minimum(1.0, (DURATION - t) / 2.2)
master_env = fade_in * fade_out

left = np.tanh(left * master_env * 1.15) * 0.85
right = np.tanh(right * master_env * 1.15) * 0.85

stereo = np.column_stack((left, right))
pcm = (stereo * 32767).astype(np.int16)

os.makedirs(r'e:\EXE\Gemini\promo', exist_ok=True)
out_wav = r'e:\EXE\Gemini\promo\bgm.wav'
with wave.open(out_wav, 'wb') as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(pcm.tobytes())

print('Generated BGM:', out_wav)
