# Main-menu narration (7.12): each line of lines.json spoken by the male
# Hebrew voice in each style, one mp3 per line, into voice-menu/out/.
import asyncio, json, os, edge_tts
here = os.path.dirname(os.path.abspath(__file__))
cfg = json.load(open(os.path.join(here, 'lines.json'), encoding='utf-8'))
async def main():
    for style, p in cfg['styles'].items():
        d = os.path.join(here, 'out', style); os.makedirs(d, exist_ok=True)
        for i, text in enumerate(cfg['lines']):
            for attempt in range(4):
                try:
                    await edge_tts.Communicate(text, 'he-IL-AvriNeural', rate=p['rate'], pitch=p['pitch']).save(os.path.join(d, '%02d.mp3' % i)); break
                except Exception as e:
                    print('retry', style, i, e); await asyncio.sleep(3)
            else: raise SystemExit('failed ' + style + ' ' + str(i))
asyncio.run(main())
