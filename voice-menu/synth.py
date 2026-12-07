# Original music beds for the "Kinor David" main menu (5 styles).
# Every melody here is composed for this menu; nothing is copied.
import numpy as np, sys, json
from scipy.signal import lfilter, butter

SR = 44100
rng = np.random.default_rng(7)

def note(n):  # MIDI -> Hz
    return 440.0 * 2 ** ((n - 69) / 12)

def env_adsr(n, a, d, s, r, sr=SR):
    a, d, r = int(a * sr), int(d * sr), int(r * sr)
    e = np.full(n, s, dtype=float)
    a = min(a, n); e[:a] = np.linspace(0, 1, a, endpoint=False)
    dd = min(d, max(0, n - a)); e[a:a + dd] = np.linspace(1, s, dd, endpoint=False)
    rr = min(r, n); e[n - rr:] *= np.linspace(1, 0, rr)
    return e

def piano(f, dur, vel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    y = np.zeros(n)
    for k, amp in enumerate([1, .5, .32, .18, .12, .07, .05], 1):
        fk = f * k * (1 + 0.0004 * k * k)
        y += amp * np.sin(2 * np.pi * fk * t) * np.exp(-t * (1.2 + 0.9 * k) * (f / 400) ** .3)
    y *= np.minimum(1, t / 0.004)
    y[-int(.05 * SR):] *= np.linspace(1, 0, int(.05 * SR))
    return vel * y

def bell(f, dur, vel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    y = np.zeros(n)
    for ratio, amp, dec in [(1, 1, 1.4), (2.76, .45, 2.4), (5.4, .25, 3.5), (8.93, .12, 5)]:
        y += amp * np.sin(2 * np.pi * f * ratio * t) * np.exp(-t * dec)
    y *= np.minimum(1, t / 0.002)
    y[-int(.05 * SR):] *= np.linspace(1, 0, int(.05 * SR))
    return vel * y

def pluck(f, dur, vel=1.0, bright=0.5):
    n = int(dur * SR); p = int(SR / f)
    buf = rng.uniform(-1, 1, p)
    buf = lfilter([bright, 1 - bright], [1], buf)
    y = np.zeros(n); idx = 0
    for i in range(n):
        y[i] = buf[idx]
        nxt = (idx + 1) % p
        buf[idx] = 0.996 * 0.5 * (buf[idx] + buf[nxt])
        idx = nxt
    y[-int(.03 * SR):] *= np.linspace(1, 0, int(.03 * SR))
    return vel * y

def pad(freqs, dur, vel=1.0, att=0.8, rel=1.0, cutoff=1800):
    n = int(dur * SR); t = np.arange(n) / SR
    y = np.zeros(n)
    for f in freqs:
        for det in (-0.12, 0.0, 0.11):
            ph = rng.uniform(0, 2 * np.pi)
            fd = f * 2 ** (det / 12)
            # soft saw from a few harmonics
            for k in range(1, 7):
                y += (1 / k) * np.sin(2 * np.pi * fd * k * t + ph * k)
    b, a = butter(2, cutoff / (SR / 2))
    y = lfilter(b, a, y)
    y /= max(1e-9, np.max(np.abs(y)))
    return vel * y * env_adsr(n, att, .3, .85, rel)

def strings(freqs, dur, vel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / .6)
    y = np.zeros(n)
    for f in freqs:
        for det in (-0.08, 0.07):
            ph = np.cumsum(2 * np.pi * f * 2 ** (det / 12) * vib / SR)
            for k in range(1, 9):
                y += (1 / k) * np.sin(k * ph + rng.uniform(0, 6))
    b, a = butter(2, 2600 / (SR / 2)); y = lfilter(b, a, y)
    y /= max(1e-9, np.max(np.abs(y)))
    return vel * y * env_adsr(n, .5, .3, .9, .8)

def bass(f, dur, vel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    y = np.sin(2 * np.pi * f * t) + .35 * np.sin(4 * np.pi * f * t) + .12 * np.sin(6 * np.pi * f * t)
    return vel * y * env_adsr(n, .01, .2, .7, .08)

def kick(vel=1.0):
    n = int(.35 * SR); t = np.arange(n) / SR
    f = 50 + 90 * np.exp(-t * 30)
    return vel * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)

def hat(vel=1.0, dur=.06):
    n = int(dur * SR); t = np.arange(n) / SR
    b, a = butter(2, 7000 / (SR / 2), 'high')
    return vel * lfilter(b, a, rng.uniform(-1, 1, n)) * np.exp(-t * 60)

def shaker(vel=1.0):
    n = int(.09 * SR); t = np.arange(n) / SR
    b, a = butter(2, [3500 / (SR / 2), 9000 / (SR / 2)], 'band')
    return vel * lfilter(b, a, rng.uniform(-1, 1, n)) * np.sin(np.pi * t / t[-1]) ** 2

def frame_drum(vel=1.0):  # soft darbuka-like "dum"
    n = int(.4 * SR); t = np.arange(n) / SR
    f = 90 + 60 * np.exp(-t * 25)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7)
    slap = lfilter(*butter(2, 1500 / (SR / 2)), rng.uniform(-1, 1, n)) * np.exp(-t * 40) * .4
    return vel * (body + slap)

def reverb(x, mix=.25, size=1.0):
    out = np.zeros(len(x) + SR * 2)
    xx = np.concatenate([x, np.zeros(SR * 2)])
    for d, g in [(1557, .84), (1617, .83), (1491, .82), (1422, .81), (1277, .80), (1356, .79)]:
        d = int(d * size * SR / 25000)
        y = np.zeros_like(xx)
        b = np.zeros(d + 1); b[0] = 1
        a = np.zeros(d + 1); a[0] = 1; a[d] = -g
        y = lfilter(b, a, xx)
        out += y
    for d in (225, 556, 441, 341):
        d = int(d * SR / 25000)
        b = np.zeros(d + 1); b[0] = -.5; b[d] = 1
        a = np.zeros(d + 1); a[0] = 1; a[d] = -.5
        out = lfilter(b, a, out)
    b, a = butter(1, 5000 / (SR / 2)); out = lfilter(b, a, out)
    out /= max(1e-9, np.max(np.abs(out))) / max(1e-9, np.max(np.abs(x)))
    return (1 - mix) * xx + mix * out

class Track:
    def __init__(self, seconds):
        self.y = np.zeros(int(seconds * SR) + SR * 4)
    def add(self, sig, at):
        i = int(at * SR); j = min(len(self.y), i + len(sig))
        self.y[i:j] += sig[:j - i]

# ---------------- the five beds ----------------
# Each returns (signal, intro_seconds): the intro is the opening phrase played
# loud; after it the same harmony keeps looping softly under the narration.

def chords_loop(tr, start, end, bar, progression, voice_fn):
    t = start; i = 0
    while t < end:
        voice_fn(tr, t, progression[i % len(progression)], bar)
        t += bar; i += 1

def bed_calm(total):  # 1: calm & festive - D major, bells + warm pad, 72 bpm
    beat = 60 / 72; bar = beat * 4
    tr = Track(total)
    prog = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]]  # D Bm G A
    def v(tr, t, ch, bar):
        tr.add(pad([note(x) for x in ch[1:]], bar + .9, .22, att=.6, rel=.9), t)
        tr.add(bass(note(ch[0] - 12), bar * .95, .28), t)
    chords_loop(tr, 0, total, bar, prog, v)
    melody = [(74, 0, 1), (78, 1, 1), (81, 2, 1.5), (79, 3.5, .5), (78, 4, 1), (76, 5, 1), (74, 6, 2),
              (71, 8, 1), (74, 9, 1), (79, 10, 1.5), (78, 11.5, .5), (76, 12, 1), (73, 13, 1), (76, 14, 2)]
    for n, b, l in melody: tr.add(bell(note(n), l * beat + 1.2, .30), b * beat)
    # gentle bell sparkle each bar after the intro
    t = bar * 4; k = 0
    while t < total:
        for j, n in enumerate([81, 78, 74, 78][k % 2:][:3]):
            tr.add(bell(note(n), 1.6, .10), t + j * beat * 1.0 + beat)
        t += bar * 2; k += 1
    return tr.y, bar * 4

def bed_happy(total):  # 2: happy & inviting - G major, plucks + shaker, 118 bpm
    beat = 60 / 118; bar = beat * 4
    tr = Track(total)
    prog = [[43, 55, 59, 62], [48, 55, 60, 64], [40, 52, 55, 59], [50, 54, 57, 62]]  # G C Em D
    def v(tr, t, ch, bar):
        tr.add(bass(note(ch[0] - 12), beat * .9, .32), t)
        tr.add(bass(note(ch[0] - 12), beat * .9, .25), t + beat * 2.5)
        arp = ch[1:] + [ch[2] + 12]
        for j in range(8):
            tr.add(pluck(note(arp[j % 4] + 12), beat * .9, .20, .6), t + j * beat / 2)
        for j in range(8): tr.add(shaker(.06 if j % 2 else .1), t + j * beat / 2)
        tr.add(kick(.30), t); tr.add(kick(.25), t + beat * 2)
    chords_loop(tr, 0, total, bar, prog, v)
    mel = [(74, 0, .5), (76, .5, .5), (79, 1, 1), (79, 2, .5), (81, 2.5, .5), (83, 3, 1),
           (84, 4, .75), (83, 4.75, .25), (81, 5, .5), (79, 5.5, .5), (76, 6, 2),
           (76, 8, .5), (79, 8.5, .5), (83, 9, 1), (81, 10, .5), (79, 10.5, .5), (76, 11, 1),
           (78, 12, .5), (79, 12.5, .5), (81, 13, 1), (79, 14, 2)]
    for n, b, l in mel: tr.add(piano(note(n), l * beat + .5, .38), b * beat)
    return tr.y, bar * 4

def bed_serious(total):  # 3: serious & dignified - D minor, strings, 60 bpm
    beat = 60 / 60; bar = beat * 4
    tr = Track(total)
    prog = [[50, 57, 62, 65], [46, 53, 58, 62], [48, 55, 60, 64], [45, 52, 57, 61]]  # Dm Bb C A
    def v(tr, t, ch, bar):
        tr.add(strings([note(x) for x in ch[1:]], bar + .6, .24), t)
        tr.add(bass(note(ch[0] - 12), bar * .9, .30), t)
    chords_loop(tr, 0, total, bar, prog, v)
    mel = [(69, 0, 1.5), (70, 1.5, .5), (72, 2, 2), (74, 4, 1.5), (72, 5.5, .5), (70, 6, 2),
           (69, 8, 2), (67, 10, 1), (65, 11, 1), (64, 12, 2), (61, 14, 2)]
    for n, b, l in mel: tr.add(piano(note(n), l * beat + .8, .40), b * beat)
    tr.add(frame_drum(.25), 0)
    return tr.y, bar * 3

def bed_rhythm(total):  # 4: rhythmic & short - A minor, bass + drums + pluck riff, 100 bpm
    beat = 60 / 100; bar = beat * 4
    tr = Track(total)
    prog = [[45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62], [40, 56, 59, 64]]  # Am F G E
    def v(tr, t, ch, bar):
        for b, vel in [(0, .34), (1.5, .26), (2, .3), (3.5, .22)]:
            tr.add(bass(note(ch[0] - 12), beat * .45, vel), t + b * beat)
        tr.add(frame_drum(.32), t); tr.add(frame_drum(.22), t + beat * 1.5); tr.add(frame_drum(.3), t + beat * 2)
        for j in range(8): tr.add(hat(.07 if j % 2 else .11), t + j * beat / 2)
        tr.add(pad([note(x) for x in ch[1:]], bar, .10, att=.05, rel=.3, cutoff=1400), t)
    chords_loop(tr, 0, total, bar, prog, v)
    riff = [(69, 0), (72, .5), (76, 1), (74, 1.5), (72, 2), (71, 2.5), (69, 3),
            (65, 4), (69, 4.5), (72, 5), (74, 5.5), (72, 6), (69, 7),
            (67, 8), (71, 8.5), (74, 9), (72, 9.5), (71, 10), (67, 11),
            (68, 12), (71, 12.5), (74, 13), (76, 14)]
    for n, b in riff: tr.add(pluck(note(n + 12), beat * .8, .32, .7), b * beat)
    return tr.y, bar * 2

def bed_warm(total):  # 5: warm & family - F major, piano waltz, 84 bpm 3/4
    beat = 60 / 84; bar = beat * 3
    tr = Track(total)
    prog = [[41, 57, 60, 65], [46, 58, 62, 65], [36, 55, 60, 64], [41, 57, 60, 65],
            [38, 57, 62, 65], [46, 58, 62, 65], [36, 55, 58, 64], [41, 57, 60, 65]]  # F Bb C F Dm Bb C7 F
    def v(tr, t, ch, bar):
        tr.add(bass(note(ch[0] - 12), beat * .95, .28), t)
        for j in (1, 2):
            for x in ch[1:]: tr.add(piano(note(x), beat * .9, .09), t + j * beat)
        tr.add(pad([note(x) for x in ch[1:]], bar + .5, .07, att=.4, rel=.5, cutoff=1200), t)
    chords_loop(tr, 0, total, bar, prog, v)
    mel = [(72, 0, 2), (69, 2, 1), (70, 3, 1.5), (74, 4.5, 1.5), (72, 6, 3),
           (74, 9, 2), (72, 11, 1), (70, 12, 1.5), (67, 13.5, 1.5), (69, 15, 3)]
    for n, b, l in mel: tr.add(piano(note(n), l * beat + .9, .42), b * beat)
    return tr.y, bar * 4

BEDS = {'1-calm': bed_calm, '2-happy': bed_happy, '3-serious': bed_serious, '4-rhythm': bed_rhythm, '5-warm': bed_warm}

if __name__ == '__main__':
    import soundfile as sf
    name, total, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
    y, intro = BEDS[name](total)
    y = reverb(y, .22 if name != '4-rhythm' else .12)
    y = y[:int(total * SR)]
    y /= np.max(np.abs(y)) / 0.7
    sf.write(out, y.astype(np.float32), SR)
    print(json.dumps({'intro': intro}))
