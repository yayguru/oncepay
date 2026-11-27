# Lays the voice lines on the recording at the scene marks, adds a quiet synth music bed
# and burned-in captions, outputs 1080p H.264.
import json, os, subprocess, sys
WORK, OUT = sys.argv[1], sys.argv[2]
M = json.load(open(f'{WORK}/marks.json')); VO = {l['id']: l for l in json.load(open(f'{WORK}/vo-timed.json'))}
sh = lambda a: subprocess.run(a, check=True, capture_output=True)
marks = M['marks']; total = marks[-1]['end'] + 1.0
# music bed: soft Am-F-C-G pad from sines, generated locally (no licensing)
chords = [(220, 261.63, 329.63), (174.61, 220, 261.63), (261.63, 329.63, 392), (196, 246.94, 293.66)]
expr = []
for i, c in enumerate(chords):
    expr.append('+'.join(f'sin(2*PI*{f}*t)' for f in c) + f'*between(mod(t,16),{i*4},{i*4+4})')
music = f'{WORK}/bed.wav'
sh(['ffmpeg', '-y', '-f', 'lavfi', '-i', f"aevalsrc='(" + '+'.join(expr) + f")*0.05*(0.7+0.3*sin(2*PI*0.25*t))':s=44100:d={total}", '-af', 'lowpass=f=1200,afade=t=in:d=2,afade=t=out:st=' + str(total - 3) + ':d=3', music])
inputs = ['-i', M['video'], '-i', music]
filt = []; labels = []
for i, m in enumerate(marks):
    inputs += ['-i', f"{WORK}/audio/{m['id']}.mp3"]
    d = int((m['start'] + 0.35) * 1000)
    filt.append(f'[{i+2}:a]adelay={d}|{d}[v{i}]'); labels.append(f'[v{i}]')
filt.append(f"[1:a]volume=0.55[bg]")
filt.append(''.join(labels) + f'[bg]amix=inputs={len(labels)+1}:normalize=0:duration=longest,atrim=0:{total}[a]')
def ts(x): h = int(x // 3600); mi = int(x % 3600 // 60); s = x % 60; return f'{h:02}:{mi:02}:{s:06.3f}'.replace('.', ',')
srt = []; n = 1
for m in marks:
    txt = VO[m['id']]['say'].replace('U S D 8', 'USD8').replace('E R C 8004', 'ERC-8004')
    words = txt.split(); chunks = []; cur = []
    for w in words:
        cur.append(w)
        if len(' '.join(cur)) > 52: chunks.append(' '.join(cur)); cur = []
    if cur: chunks.append(' '.join(cur))
    a = m['start'] + 0.35; b = a + VO[m['id']]['dur']; tot = sum(len(c) for c in chunks); s = a
    for c in chunks:
        e = s + (b - a) * len(c) / tot; srt.append(f'{n}\n{ts(s)} --> {ts(e)}\n{c}\n'); n += 1; s = e
open(f'{WORK}/caps.srt', 'w').write('\n'.join(srt))
vf = f"[0:v]fps=30,scale=1920:1080:flags=lanczos,subtitles={WORK}/caps.srt:force_style='FontName=DejaVu Sans,FontSize=15,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H80000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=22'[vo]"
sh(['ffmpeg', '-y', *inputs, '-filter_complex', ';'.join(filt + [vf]), '-map', '[vo]', '-map', '[a]', '-t', str(total), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', OUT])
d = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', OUT]).decode())
print(f'{OUT} {d:.1f}s')
