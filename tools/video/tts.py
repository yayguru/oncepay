# ElevenLabs TTS, voice "Ya". Key from ELEVENLABS_API_KEY (never printed).
import json, os, subprocess, urllib.request, sys
VOICE = os.environ.get('ELEVEN_VOICE_ID', 'kT0x3PDWOLWEYDZzl4JT')
here = os.path.dirname(os.path.abspath(__file__))
work = sys.argv[1]
os.makedirs(f'{work}/audio', exist_ok=True)
L = json.load(open(f'{here}/vo.json'))
for i, ln in enumerate(L):
    out = f"{work}/audio/{ln['id']}.mp3"
    if os.path.exists(out): continue
    body = {'text': ln['say'], 'model_id': 'eleven_multilingual_v2',
            'previous_text': L[i-1]['say'] if i else '', 'next_text': L[i+1]['say'] if i + 1 < len(L) else '',
            'voice_settings': {'stability': 0.5, 'similarity_boost': 0.75, 'style': 0.15, 'use_speaker_boost': True, 'speed': 1.05}}
    req = urllib.request.Request(f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128', data=json.dumps(body).encode(),
                                 headers={'xi-api-key': os.environ['ELEVENLABS_API_KEY'], 'Content-Type': 'application/json'})
    open(out, 'wb').write(urllib.request.urlopen(req, timeout=300).read())
for ln in L:
    ln['dur'] = round(float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f"{work}/audio/{ln['id']}.mp3"]).decode()), 2)
json.dump(L, open(f'{work}/vo-timed.json', 'w'), indent=1)
print('total voice', round(sum(l['dur'] for l in L), 1), 's')
