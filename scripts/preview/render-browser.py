#!/usr/bin/env python3
"""Optional Chromium screenshots and overflow check of interactive preview.
Requires developer-installed Playwright + Chromium; does not download anything."""
import argparse, json, os, subprocess, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--out',default='.preview/browser')
parser.add_argument('--widths',default='320,360,390,430,640')
parser.add_argument('--themes',default='dark,light')
parser.add_argument('--screens',default='')
args=parser.parse_args()
out=Path(args.out);out.mkdir(parents=True,exist_ok=True)
base='http://127.0.0.1:4179'
server=subprocess.Popen(['node','scripts/preview/server.mjs'],env={**os.environ,'PREVIEW_PORT':'4179'})
try:
    for _ in range(30):
        try:
            with urllib.request.urlopen(base+'/scenarios',timeout=1) as f:names=json.load(f)
            break
        except OSError:time.sleep(.1)
    else:raise RuntimeError('Preview server not ready')
    reports=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        page=browser.new_page(viewport={'width':900,'height':1000},device_scale_factor=2)
        page.goto(base);page.wait_for_selector('.incoming')
        for name in names:
            if args.screens and name not in args.screens.split(','):continue
            for width in map(int,args.widths.split(',')):
                for theme in args.themes.split(','):
                    page.select_option('#width',str(width));page.select_option('#theme',theme)
                    with page.expect_response(lambda r:r.url.endswith('/scenario')):
                        page.evaluate("(name)=>{document.querySelector('#scenario').value=name;document.querySelector('#scenario').dispatchEvent(new Event('change'))}",name)
                    page.wait_for_selector('.incoming')
                    page.evaluate("document.fonts.ready")
                    page.locator('#phone').screenshot(path=str(out/f'{name}-{width}-{theme}.png'))
                    report=page.evaluate("""()=>{
                     const phone=document.querySelector('#phone'),bounds=phone.getBoundingClientRect();
                     const clipped=[...phone.querySelectorAll('.textnode.nowrap,.flexbutton')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent);
                     const badAreas=[...phone.querySelectorAll('[role=button]')].filter(e=>{let r=e.getBoundingClientRect();return r.width<24||r.height<24}).map(e=>e.getAttribute('aria-label'));
                     return {height:bounds.height,clipped,badAreas};
                    }""")
                    reports.append({'screen':name,'width':width,'theme':theme,**report})
        browser.close()
    (out/'layout-report.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2))
finally:
    server.terminate();server.wait()
