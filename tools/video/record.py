# Drives the real OncePay web app (and real transactions) while recording the screen.
# Each scene lasts at least as long as its voice line. Writes marks.json for assembly.
#   python3 tools/video/record.py video-work   (env: NETWORK=aevum-fork|aevum-testnet, RPC_URL)
import asyncio, json, os, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright

WORK = sys.argv[1]
NETWORK = os.environ.get('NETWORK', 'aevum-testnet')
FORK = NETWORK != 'aevum-testnet'
RPC = os.environ.get('RPC_URL', 'https://rpc-test.qday.info')
WEB = os.environ.get('WEB', 'http://127.0.0.1:4480')
PROXY = os.environ.get('PROXY', 'http://127.0.0.1:8546')
APP = f"{WEB}/?rpc={RPC}&dep=deployment.fork.json" if FORK else f"{WEB}/"
SLIDES = 'file://' + os.path.abspath(os.path.join(os.path.dirname(__file__), 'slides.html'))
NOTE = 'Recorded on a local fork of Aevum testnet (chain 44005, real tUSD8 contract)' if FORK else 'Live on Aevum testnet · test tokens only · MIT'
VO = {l['id']: l for l in json.load(open(f'{WORK}/vo-timed.json'))}
SHIM = "window.ethereum={isMetaMask:true,_n:0,request:async({method,params})=>{const r=await fetch('%s',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++window.ethereum._n,method,params:params||[]})});const j=await r.json();if(j.error){const e=new Error(j.error.message);e.code=j.error.code;throw e}return j.result},on(){},removeListener(){}};" % PROXY

marks = []
T0 = None

def role(r):
    urllib.request.urlopen(f'{PROXY}/role/{r}').read()

async def scene(pg, sid, action=None):
    if sid not in VO: return
    start = time.monotonic() - T0
    if action: await action()
    end_min = start + VO[sid]['dur'] + 0.8
    while time.monotonic() - T0 < end_min: await asyncio.sleep(0.05)
    marks.append({'id': sid, 'start': round(start, 2), 'end': round(time.monotonic() - T0, 2)})
    print(sid, marks[-1], flush=True)

async def scroll(pg, sel, block='start'):
    await pg.evaluate(f"document.querySelector('{sel}').scrollIntoView({{behavior:'smooth',block:'{block}'}})")
    await pg.wait_for_timeout(700)

async def toast_done(pg, text, timeout=120000):
    await pg.wait_for_function(f"document.getElementById('toast').innerText.includes('{text}')", timeout=timeout)

async def main():
    global T0
    os.makedirs(f'{WORK}/raw', exist_ok=True)
    for f in os.listdir(f'{WORK}/raw'): os.remove(f'{WORK}/raw/{f}')
    async with async_playwright() as p:
        b = await p.chromium.launch(channel='chrome', headless=True)
        ctx = await b.new_context(viewport={'width': 1024, 'height': 576}, record_video_dir=f'{WORK}/raw', record_video_size={'width': 1280, 'height': 720})
        await ctx.add_init_script(SHIM)
        pg = await ctx.new_page()
        T0 = time.monotonic()
        role('owner')
        await pg.goto(f'{SLIDES}?s=title&note={NOTE}')
        await scene(pg, 'title')
        await pg.goto(f'{SLIDES}?s=problem')
        await scene(pg, 'problem')

        await pg.goto(APP)
        await pg.wait_for_function("document.getElementById('auditNote').innerText.includes('events')", timeout=60000)
        async def overview():
            await pg.wait_for_timeout(5000)
            await scroll(pg, '#payeeTbl', 'center')
            await pg.wait_for_timeout(2500)
            await pg.evaluate("window.scrollTo({top:0,behavior:'smooth'})")
        await scene(pg, 'overview', overview)

        async def preview():
            role('agent'); await pg.click('#connect'); await pg.wait_for_timeout(800)
            await scroll(pg, '#instr', 'center')
            await pg.fill('#instr', '')
            await pg.type('#instr', 'Pay Maria 0.10 for translation and Juan 0.20 for testing, November', delay=28)
            await pg.click('#preview'); await toast_done(pg, 'checked against')
        await scene(pg, 'preview', preview)

        async def pay():
            await pg.click('#payAsAgent')
            await toast_done(pg, 'Pay Juan 0.20: confirmed')
            await scroll(pg, '#auditTbl', 'center')
        await scene(pg, 'pay', pay)

        async def retry():
            await scroll(pg, '#instr', 'center')
            await pg.click('#preview'); await toast_done(pg, 'checked against')
            await pg.wait_for_timeout(2500)
            env = dict(os.environ, DEPLOYMENT='docs/deployment.fork.json' if FORK else 'docs/deployment.json')
            subprocess.run(['node', 'scripts/replay.mjs', 'Pay Maria 0.10 for translation, November'], check=True, env=env)
            await pg.click('#loadVault')
            await pg.wait_for_function("document.querySelector('#auditTbl').innerText.includes('retry ignored')", timeout=60000)
            await scroll(pg, '#auditTbl', 'center')
        await scene(pg, 'retry', retry)

        async def cap():
            await scroll(pg, '#instr', 'center')
            await pg.fill('#instr', '')
            await pg.type('#instr', 'Pay Juan 0.40 for extra testing, November', delay=28)
            await pg.click('#preview'); await toast_done(pg, 'checked against')
        await scene(pg, 'cap', cap)

        async def approval():
            await pg.fill('#instr', '')
            await pg.type('#instr', 'Pay Maria 0.30 for bonus, November', delay=28)
            await pg.click('#preview'); await toast_done(pg, 'checked against')
            await pg.click('#payAsAgent'); await toast_done(pg, 'confirmed')
            role('owner'); await pg.click('#connect')
            await pg.wait_for_selector('[data-approve]', state='visible', timeout=60000)
            await scroll(pg, '#pending', 'center')
            await pg.wait_for_timeout(1200)
            await pg.click('[data-approve]'); await toast_done(pg, 'Approve: confirmed')
        await scene(pg, 'approval', approval)

        async def revoke():
            await scroll(pg, '#sessionCard', 'center')
            await pg.click('#revoke'); await toast_done(pg, 'Revoke agent: confirmed')
            await pg.wait_for_function("document.getElementById('sessionKv').innerText.includes('Revoked')", timeout=60000)
            await pg.wait_for_timeout(1000)
            await scroll(pg, '#instr', 'center')
            await pg.fill('#instr', '')
            await pg.type('#instr', 'Pay Maria 0.05 for review, November', delay=28)
            await pg.click('#preview'); await toast_done(pg, 'checked against')
        await scene(pg, 'revoke', revoke)

        if not FORK:
            href = await pg.evaluate("[...document.querySelectorAll('#auditTbl tbody tr')].find(r=>r.innerText.includes('paid'))?.querySelector('td:last-child a')?.href")
            async def explorer():
                await pg.goto(href); await pg.wait_for_timeout(6000)
            await scene(pg, 'explorer', explorer)

        await pg.goto(f'{SLIDES}?s=arch')
        await scene(pg, 'arch')
        await pg.goto(f'{SLIDES}?s=close&note={NOTE}')
        await scene(pg, 'close')
        await pg.wait_for_timeout(1500)
        vid = pg.video
        await ctx.close(); await b.close()
        path = await vid.path()
    json.dump({'video': str(path), 'marks': marks, 'fork': FORK}, open(f'{WORK}/marks.json', 'w'), indent=1)
    print('recorded', path)

asyncio.run(main())
