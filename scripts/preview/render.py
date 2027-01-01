#!/usr/bin/env python3
"""Offline Flex approximation; render actual snapshot JSON, no LINE/API calls.
Uses Pillow with RAQM for shaped Thai. Not equivalent to native LINE typography."""
import argparse, json, pathlib, re
from PIL import Image, ImageDraw, ImageFont, features
from functools import lru_cache
ROOT=pathlib.Path(__file__).resolve().parents[2]
UNITS={'none':0,'xs':4,'sm':8,'md':12,'lg':16,'xl':20,'xxl':24}
SIZES={'xxs':11,'xs':12,'sm':13,'md':14,'lg':17,'xl':20,'xxl':24,'3xl':28,'4xl':32,'5xl':36}
BUBBLES={'nano':120,'micro':160,'kilo':240,'mega':300,'giga':350,'deca':400,'hecto':500}
FONTS=pathlib.Path('/usr/share/fonts/truetype/noto')
SCALE=2
@lru_cache(None)
def font(size,bold=False,script='thai'):
    suffix='Bold.ttf' if bold else 'Regular.ttf'
    if script=='symbol':path=pathlib.Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
    else:path=FONTS/(('NotoSansThai-' if script=='thai' else 'NotoSans-')+suffix)
    return ImageFont.truetype(str(path),int(size*SCALE))
def mixed_runs(s,f):
    size=f.size/SCALE;bold='Bold' in str(f.path)
    def script(c):
        return 'thai' if '\u0e00'<=c<='\u0e7f' else 'symbol' if ord(c)>=0x2000 else 'latin'
    runs=[]
    for c in s:
        kind=script(c)
        if runs and runs[-1][0]==kind:runs[-1]=(kind,runs[-1][1]+c)
        else:runs.append((kind,c))
    return [(chunk,font(size,bold,kind)) for kind,chunk in runs]
def measure(s,f): return sum(ff.getlength(chunk) for chunk,ff in mixed_runs(s,f))/SCALE
def unit(v,default=0):
    if v is None:return default
    if isinstance(v,(float,int)):return v
    if v in UNITS:return UNITS[v]
    try:return float(v.removesuffix('px'))
    except ValueError:return default
def dims(v,w,default):return float(v[:-1])*w/100 if isinstance(v,str) and v.endswith('%') else unit(v,default)
# Keep Thai combining vowel/tone graphemes together. Word boundaries are an
# approximation; the HTML renderer delegates actual wrapping to the browser.
def clusters(s):
    import unicodedata
    r=[]
    for c in s:
        if (unicodedata.combining(c) or unicodedata.category(c) in ('Mn','Mc','Me')) and r:r[-1]+=c
        else:r.append(c)
    return r
def wrap(s,f,w):
    lines=[]
    for paragraph in s.split('\n'):
        current=''
        for word in re.split(r'( +)',paragraph):
            if measure(current+word,f)<=w:current+=word;continue
            if current.strip():lines.append(current.rstrip());current=''
            if measure(word,f)<=w:current=word.lstrip();continue
            for c in clusters(word):
                if current and measure(current+c,f)>w:lines.append(current);current=''
                current+=c
        lines.append(current.rstrip())
    return lines or ['']
def image_asset(url):
    f=ROOT/'assets'/'icons'/(str(url).split('/')[-1].split('?')[0])
    return Image.open(f).convert('RGBA') if f.exists() else None
def render_msg(msg,width,theme):
    canvas=Image.new('RGB',(width*SCALE,2800*SCALE),'#171a19' if theme=='dark' else '#dce6ee')
    draw=ImageDraw.Draw(canvas)
    findings=[]
    def rect(x,y,w,h,color,r=0,outline=None):
        b=tuple(round(v*SCALE) for v in (x,y,x+w,y+h));draw.rounded_rectangle(b,radius=int(r*SCALE),fill=color,outline=outline,width=SCALE)
    def label(txt,x,y,w,sz=13,bold=False,color='#202020',align='start',wrapped=True,linesmax=None,dry=False):
        f=font(sz,bold);lines=wrap(txt,f,max(2,w)) if wrapped else [txt];lh=sz*1.4
        if linesmax is not None:lines=lines[:linesmax]
        for i,line in enumerate(lines):
            tw=measure(line,f)
            if tw>w+1:findings.append({'label':txt,'width':round(w,1),'needed':round(tw,1)})
            if not dry:
                xx=x+max(0,w-tw)/2 if align=='center' else x+max(0,w-tw) if align=='end' else x
                for chunk,ff in mixed_runs(line,f):
                    draw.text((round(xx*SCALE),round((y+i*lh+sz)*SCALE)),chunk,font=ff,fill=color,anchor='ls')
                    xx+=ff.getlength(chunk)/SCALE
        return lh*len(lines)
    def node(n,x,y,w,dry=False):
        typ=n.get('type');w=min(w,dims(n.get('width'),w,w),dims(n.get('maxWidth'),w,w))
        if typ=='text':
            sz=SIZES.get(n.get('size'),unit(n.get('size'),14))
            tx=n.get('text') or ''.join(c.get('text','') for c in n.get('contents',[]))
            return label(tx,x,y,w,sz,n.get('weight')=='bold',n.get('color','#202020'),n.get('align','start'),n.get('wrap',False),n.get('maxLines'),dry)
        if typ in ('image','icon'):
            size=n.get('size',n.get('width','24px'));s=SIZES.get(size,dims(size,w,24))
            s=min(w,s)
            if size=='full':s=w
            if n.get('aspectRatio') and ':' in n['aspectRatio']:pass
            if not dry:
                img=image_asset(n.get('url'))
                if img:
                    img.thumbnail((int(s*SCALE),int(s*SCALE)),Image.Resampling.LANCZOS)
                    ix=x+(w-s)/2 if n.get('align')=='center' else x+w-s if n.get('align')=='end' else x
                    canvas.paste(img,(round(ix*SCALE),round(y*SCALE)),img)
            return s
        if typ=='separator':
            if not dry:rect(x,y,w,1,n.get('color','#e2e4e3'))
            return 1
        if typ=='button':
            h=40 if n.get('height')=='sm' else 48;style=n.get('style','secondary');txt=n.get('action',{}).get('label','')
            bg=n.get('color','#22a65a') if style=='primary' else '#f1f1f1' if style=='secondary' else None
            if bg and not dry:rect(x,y,w,h,bg,7)
            label(txt,x+5,y+(h-14*1.4)/2,w-10,13,True,'#ffffff' if style=='primary' else n.get('color','#30463a'),'center',False,dry=dry)
            return h
        if typ in ('filler','spacer'):return unit(n.get('size'),0)
        if typ=='box':
            p={k:unit(n.get(f,n.get('paddingAll')),0) for k,f in [('Top','paddingTop'),('Bottom','paddingBottom'),('Left','paddingStart'),('Right','paddingEnd')]}
            cs=n.get('contents',[]);gap=unit(n.get('spacing'));ww=max(2,w-p['Left']-p['Right']);xx=x+p['Left'];yy=y+p['Top']
            layouts=[]
            if n.get('layout')=='horizontal':
                fixed=[]
                for c in cs:
                    if c.get('flex')==0:
                        sz=c.get('width',c.get('size')) 
                        fw=dims(sz,ww,SIZES.get(sz,0)) if c.get('type') in ['image','icon','box'] else measure(c.get('text',''),font(SIZES.get(c.get('size'),13),c.get('weight')=='bold'))
                        fixed.append(min(ww,fw or 14))
                    else:fixed.append(None)
                rem=max(0,ww-gap*max(0,len(cs)-1)-sum(z or 0 for z in fixed));weight=sum(c.get('flex',1) for c,v in zip(cs,fixed) if v is None) or 1
                maxh=0
                for c,f in zip(cs,fixed):
                    cw=f if f is not None else rem*c.get('flex',1)/weight
                    ch=node(c,xx,yy,max(cw,2),True);layouts.append((c,xx,yy,max(cw,2),ch));maxh=max(maxh,ch);xx+=cw+gap
                if n.get('alignItems')=='center':layouts=[(c,a,b+(maxh-h)/2,d,h) for c,a,b,d,h in layouts]
                h=maxh+p['Top']+p['Bottom']
            else:
                for c in cs:
                    yy+=unit(c.get('margin'))
                    cw=ww
                    if c.get('type') in ('image','icon') and c.get('size')!='full':cw=min(ww,dims(c.get('size'),ww,24))
                    cx=xx+(ww-cw)/2 if n.get('alignItems')=='center' or c.get('align')=='center' else xx+ww-cw if c.get('align')=='end' else xx
                    ch=node(c,cx,yy,cw,True);layouts.append((c,cx,yy,cw,ch));yy+=ch+gap
                h=max(0,yy-y-(gap if cs else 0)+p['Bottom'])
            original_h=h
            h=max(h,unit(n.get('height')),unit(n.get('minHeight')))
            if n.get('layout')!='horizontal' and n.get('justifyContent')=='center' and h>original_h:
                layouts=[(c,a,b+(h-original_h)/2,d,ch) for c,a,b,d,ch in layouts]
            if not dry:
                if n.get('backgroundColor') or n.get('borderColor'):rect(x,y,w,h,n.get('backgroundColor'),unit(n.get('cornerRadius')),n.get('borderColor'))
                for c,a,b,d,_ in layouts:node(c,a,b,d)
            return h
        return 0
    y=12
    y+=label('KOICHAO · PREVIEW ONLY',12,y,width-24,10,True,'#b1b8b3' if theme=='dark' else '#52626d')+7
    def bubble(b,x,y):
        bw=min(width-24,BUBBLES.get(b.get('size'),300));parts=[b[k] for k in ('header','hero','body','footer') if k in b];h=sum(node(p,x,y,bw,True) for p in parts)
        rect(x,y,bw,h,'#ffffff',12)
        for p in parts:y+=node(p,x,y,bw)
        return h
    if msg.get('type')=='flex':
        b=msg['contents'];y+=bubble(b['contents'][0] if b.get('type')=='carousel' else b,12,y)
    else:
        ww=min(width-24,300);h=label(msg.get('text',''),20,y+10,ww-16,dry=True)+20;rect(12,y,ww,h,'#fff',12);label(msg.get('text',''),20,y+10,ww-16);y+=h
    y+=10;qx=12
    for q in msg.get('quickReply',{}).get('items',[]):
        txt=q['action']['label'];f=font(12);qw=measure(txt,f)+20+(20 if q.get('imageUrl') else 0)
        if qx+qw>width-12:
            y+=32;qx=12 # Wrap only for screenshot inspection; real strip scrolls horizontally.
        rect(qx,y,qw,26,'#fff',13)
        tx=qx+10
        if q.get('imageUrl'):
            im=image_asset(q['imageUrl'])
            if im:im.thumbnail((16*SCALE,16*SCALE));canvas.paste(im,(int(tx*SCALE),int((y+5)*SCALE)),im)
            tx+=20
        label(txt,tx,y+5,qw-20-(20 if q.get('imageUrl') else 0),12,wrapped=False);qx+=qw+6
    if msg.get('quickReply',{}).get('items'):y+=29
    return canvas.crop((0,0,width*SCALE,min(canvas.height,round((y+10)*SCALE)))),list({json.dumps(f):f for f in findings}.values())

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('json');parser.add_argument('--out',default='.preview/png');parser.add_argument('--widths',default='320,360,390,430,640');parser.add_argument('--themes',default='dark,light');parser.add_argument('--screens',default='')
    args=parser.parse_args();data=json.load(open(args.json));out=pathlib.Path(args.out);out.mkdir(parents=True,exist_ok=True)
    if not features.check_feature('raqm'):print('Warning: Pillow RAQM is unavailable; Thai shaping may differ.')
    report=[]
    for name,entry in data.items():
        if args.screens and name not in args.screens.split(','):continue
        if not entry['messages']:continue
        for w in map(int,args.widths.split(',')):
            for theme in args.themes.split(','):
                image,issues=render_msg(entry['messages'][-1],w,theme);dest=out/f'{name}-{w}-{theme}.png';image.save(dest)
                report.append({'screen':name,'width':w,'theme':theme,'height':image.height/SCALE,'potential_overflows':issues})
    (out/'layout-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print('Rendered',len(report),'screens to',out)
