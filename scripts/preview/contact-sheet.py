"""Combine current synthetic screenshot PNGs without redrawing the cards."""
import argparse
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--dir',default='.preview/png');p.add_argument('--out',default='.preview/overview.png');p.add_argument('--width',default='390');p.add_argument('--theme',default='dark');p.add_argument('--screens',default='home,review,availability,inventory,schedule,payment')
a=p.parse_args();names=a.screens.split(',');tiles=[]
for n in names:
    im=Image.open(Path(a.dir)/(n+'-'+a.width+'-'+a.theme+'.png')).convert('RGB')
    im=im.crop((0,0,int(a.width)*2,im.height))
    tiles.append((n,im))
cols=min(3,len(tiles));rows=(len(tiles)+cols-1)//cols
w=max(im.width for _,im in tiles)+24;heights=[max(im.height for _,im in tiles[i*cols:(i+1)*cols])+50 for i in range(rows)]
out=Image.new('RGB',(cols*w,sum(heights)+62),'#e4eae6')
d=ImageDraw.Draw(out);f=ImageFont.truetype('/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',24)
d.text((14,12),'KOICHAO - Synthetic Flex approximation (not native LINE)',font=f,fill='#21362a')
for k,(name,im) in enumerate(tiles):
    row,col=divmod(k,cols);x=col*w+12;y=58+sum(heights[:row])
    d.text((x,y),name+' / '+a.width+'px '+a.theme,font=f,fill='#21362a');out.paste(im,(x,y+34))
out.save(a.out)
