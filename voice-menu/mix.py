# Mix narration lines over an original bed: melody alone first, then soft
# under the voice, rising a little and fading at the end.
import numpy as np, subprocess, sys, json, soundfile as sf, os
sys.path.insert(0, os.path.dirname(__file__))
import synth
SR = synth.SR

def load_line(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-af',
        'silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_threshold=-45dB:stop_duration=0.25',
        '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(float)

style, lines_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]
P = {  # voice start (s), gap after greeting, gap between lines, music level under voice
    '1-calm':    dict(start=3.4, first=0.8, gap=0.55, under=0.45),
    '2-happy':   dict(start=4.1, first=0.6, gap=0.40, under=0.45),
    '3-serious': dict(start=4.0, first=0.9, gap=0.60, under=0.42),
    '4-rhythm':  dict(start=2.4, first=0.5, gap=0.30, under=0.55, lead=1.7),
    '5-warm':    dict(start=4.3, first=0.8, gap=0.50, under=0.45),
}[style]
files = sorted(f for f in os.listdir(lines_dir) if f.endswith('.mp3'))
lines = [load_line(os.path.join(lines_dir, f)) for f in files]
voice_len = sum(len(l) for l in lines) / SR + P['first'] + P['gap'] * (len(lines) - 2)
end_voice = P['start'] + voice_len
total = end_voice + 3.0

voice = np.zeros(int(total * SR) + SR)
t = P['start']
for i, l in enumerate(lines):
    i0 = int(t * SR); voice[i0:i0 + len(l)] += l
    t += len(l) / SR + (P['first'] if i == 0 else P['gap'])
voice = voice[:int(total * SR)]
v_rms = np.sqrt(np.mean(voice[np.abs(voice) > 0.02] ** 2))
voice *= 0.18 / v_rms

synth.rng = np.random.default_rng(7)
bed, _ = synth.BEDS[style](total + 2)
bed = synth.reverb(bed, .12 if style == '4-rhythm' else .22)[:len(voice)]
bed /= np.sqrt(np.mean(bed ** 2)) / 0.16   # bed at about the voice level when loud

tt = np.arange(len(voice)) / SR
g = np.interp(tt, [0, P['start'] - 0.7, P['start'] - 0.05, end_voice, end_voice + 0.8, total - 2.2, total],
                  [P.get('lead',1), P.get('lead',1), P['under'], P['under'], 0.9, 0.9, 0.0])
g[:int(0.02 * SR)] *= np.linspace(0, 1, int(0.02 * SR))
mix = voice + bed * g
mix = np.concatenate([np.zeros(int(0.3 * SR)), mix])
from scipy.signal import butter, lfilter
mix = lfilter(*butter(2, 80/(SR/2), 'high'), mix)
from scipy.signal import resample_poly
mix = resample_poly(mix, 1, 2)
SR2 = SR // 2
# gentle limiter then peak -2 dB
mix = np.tanh(mix * 1.2) / 1.2
mix *= 10 ** (-2 / 20) / np.max(np.abs(mix))
tmp = out + '.f.wav'; sf.write(tmp, mix.astype(np.float32), SR2)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp, '-ar', '22050', '-ac', '1', '-c:a', 'pcm_s16le', out], check=True)
os.remove(tmp)
print(json.dumps({'style': style, 'seconds': round(len(mix) / SR2, 1)}))
