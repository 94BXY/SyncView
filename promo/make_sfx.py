import wave
import numpy as np
import os

SR = 44100
DURATION = 30.0
N = int(SR * DURATION)

left = np.zeros(N, dtype=np.float64)
right = np.zeros(N, dtype=np.float64)
rng = np.random.default_rng(2026)

def add_stereo(t0, sig_l, sig_r=None):
    if sig_r is None:
        sig_r = sig_l
    i0 = int(t0 * SR)
    if i0 < 0:
        sig_l = sig_l[-i0:]
        sig_r = sig_r[-i0:]
        i0 = 0
    i1 = min(N, i0 + len(sig_l))
    length = i1 - i0
    if length <= 0:
        return
    left[i0:i1] += sig_l[:length]
    right[i0:i1] += sig_r[:length]

def ui_pop(t0, pitch=520.0, amp=0.28, pan=0.0):
    dur = 0.14
    st = np.linspace(0, dur, int(SR * dur), endpoint=False)
    freq = pitch * (1.0 + 0.45 * np.exp(-st * 35.0))
    phase = 2 * np.pi * np.cumsum(freq) / SR
    sig = amp * np.sin(phase) * np.exp(-st * 28.0) * np.minimum(1.0, st / 0.004)
    add_stereo(t0, sig * (1.0 - max(0, pan) * 0.4), sig * (1.0 - max(0, -pan) * 0.4))

def mouse_click(t0, amp=0.45):
    dur = 0.045
    st = np.linspace(0, dur, int(SR * dur), endpoint=False)
    # Crisp mechanical micro-switch transient + tiny body resonance
    noise = rng.standard_normal(len(st))
    click = (0.65 * noise * np.exp(-st * 180.0) +
             0.35 * np.sin(2 * np.pi * 2400 * st) * np.exp(-st * 140.0) +
             0.25 * np.sin(2 * np.pi * 880 * st) * np.exp(-st * 90.0))
    sig = amp * click
    add_stereo(t0, sig, sig)

def slider_tick(t0, pitch=1250.0, amp=0.14):
    dur = 0.025
    st = np.linspace(0, dur, int(SR * dur), endpoint=False)
    sig = amp * np.sin(2 * np.pi * pitch * st) * np.exp(-st * 160.0)
    add_stereo(t0, sig * 0.8, sig * 1.1)

def whoosh_transition(t_center, amp=0.34, boom=True):
    dur = 0.9
    st = np.linspace(-0.4, 0.5, int(SR * dur), endpoint=False)
    noise = rng.standard_normal(len(st))
    # Smooth bandpass-ish moving average
    k = np.ones(24) / 24.0
    smooth = np.convolve(noise, k, mode='same')
    env = np.exp(-((st / 0.16) ** 2))
    wl = smooth * env * amp
    wr = np.roll(smooth, 18) * env * amp
    if boom:
        pos = np.maximum(0.0, st)
        sub = 0.36 * np.sin(2 * np.pi * (82.0 * np.exp(-pos * 9.0) + 38.0) * pos) * np.exp(-pos * 6.5) * (st >= 0)
        wl = wl + sub
        wr = wr + sub
    add_stereo(t_center - 0.4, wl, wr)

def brand_reveal_impact(t0):
    dur = 1.6
    st = np.linspace(0, dur, int(SR * dur), endpoint=False)
    # Cinematic sub drop + shimmer chord swell
    sub = 0.45 * np.sin(2 * np.pi * (95.0 * np.exp(-st * 7.5) + 42.0) * st) * np.exp(-st * 3.2)
    shimmer = np.zeros_like(st)
    for f in [523.25, 659.25, 783.99, 1046.5]:
        shimmer += 0.065 * np.sin(2 * np.pi * f * st) * np.exp(-st * 2.4) * np.minimum(1.0, st / 0.04)
    add_stereo(t0, sub + shimmer * 0.95, sub + shimmer * 1.05)

def sync_lock_chime(t0):
    # Crystal ascending harmonic lock sound
    notes = [587.33, 739.99, 880.00, 1174.66]  # D5 F#5 A5 D6
    for idx, f in enumerate(notes):
        dur = 1.1
        st = np.linspace(0, dur, int(SR * dur), endpoint=False)
        sig = (0.16 * np.sin(2 * np.pi * f * st) + 0.05 * np.sin(2 * np.pi * f * 2 * st)) * np.exp(-st * 4.5) * np.minimum(1.0, st / 0.006)
        pan_l = 0.75 if idx % 2 == 0 else 1.0
        pan_r = 1.0 if idx % 2 == 0 else 0.75
        add_stereo(t0 + idx * 0.045, sig * pan_l, sig * pan_r)

# ===== Timeline SFX Placement (Zero BGM, Pure SFX) =====

# Scene 1: Pain cards pop in -> Brand reveal
ui_pop(0.25, 420, 0.26, -0.4)
ui_pop(0.55, 360, 0.26, 0.4)
whoosh_transition(2.2, 0.30, boom=False)
brand_reveal_impact(2.2)

# Scene 2: Enter app -> Click "+ 添加窗口" twice -> Click focus tile
whoosh_transition(5.0, 0.32, boom=True)
mouse_click(6.75, 0.50)
ui_pop(6.80, 620, 0.25, 0.0)
mouse_click(8.35, 0.50)
ui_pop(8.40, 740, 0.25, 0.0)
mouse_click(9.70, 0.48)
ui_pop(9.75, 860, 0.22, 0.3)

# Scene 3: Sync closeup -> Drag slider with tactile ticks -> +0.2 click -> SYNC LOCKED!
whoosh_transition(11.5, 0.32, boom=True)
# Subtle mechanical ratchet ticks while dragging slider (13.3s to 15.7s)
for idx, tk in enumerate(np.linspace(13.35, 15.65, 18)):
    slider_tick(tk, pitch=1100 + idx * 35, amp=0.14)
mouse_click(16.28, 0.52)
sync_lock_chime(16.32)

# Scene 4: 3 Feature cards pop in sequentially
whoosh_transition(19.0, 0.30, boom=True)
ui_pop(19.30, 520, 0.26, -0.6)
ui_pop(19.65, 620, 0.26, 0.0)
ui_pop(20.00, 740, 0.26, 0.6)

# Scene 5: Outro finale reveal
whoosh_transition(25.0, 0.34, boom=True)
brand_reveal_impact(25.1)

# Soft clip limiter
left = np.tanh(left * 1.1) * 0.90
right = np.tanh(right * 1.1) * 0.90

stereo = np.column_stack((left, right))
pcm = (stereo * 32767).astype(np.int16)

os.makedirs(r'e:\EXE\Gemini\promo', exist_ok=True)
out_wav = r'e:\EXE\Gemini\promo\sfx_only.wav'
with wave.open(out_wav, 'wb') as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(pcm.tobytes())

print('Generated SFX-only track:', out_wav)
