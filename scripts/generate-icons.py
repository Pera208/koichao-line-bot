"""Generate Koichao's original Lucide-inspired Quick Reply PNG icons.

Optional design-time dependency: Pillow. Runtime has no dependency on Pillow.
Run from the repository: python scripts/generate-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'assets' / 'icons'
SIZE = 128
SCALE = 4
# A neutral mid-gray remains visible on both light and dark LINE themes.
STROKE = '#777777'
NAMES = ['book','available','calendar','quote','pickup','return','edit','payment',
         'today','revenue','stock','help','menu','incomplete','chat','offline',
         'calendar-plus','calendar-plus-light','calendar-search','camera','brand-camera','arrow-up-right','arrow-down-left','wallet','clock','phone','map-pin',
         'filter','x','arrow-left','arrow-right','refresh']


def make(name):
    image=Image.new('RGBA',(SIZE*SCALE,SIZE*SCALE),(0,0,0,0))
    d=ImageDraw.Draw(image)
    s=4.5*SCALE
    o=SIZE*SCALE/2 - 12*s
    w=round(s*1.85)
    color='#FFFFFF' if name=='calendar-plus-light' else '#876B49' if name=='brand-camera' else STROKE
    def p(pt): return (round(o+pt[0]*s),round(o+pt[1]*s))
    def line(*pts):
        coords=[p(pt) for pt in pts]; d.line(coords,fill=color,width=w,joint='curve')
        r=w/2
        for x,y in (coords[0],coords[-1]):d.ellipse((round(x-r),round(y-r),round(x+r),round(y+r)),fill=color)
    def rect(a,b,r=2):d.rounded_rectangle((*p(a),*p(b)),radius=round(r*s),outline=color,width=w)
    def circle(x,y,r):d.ellipse((*p((x-r,y-r)),*p((x+r,y+r))),outline=color,width=w)
    if name=='book':rect((3,6),(21,20));line((6,6),(8,3),(16,3),(18,6));circle(12,13,3.6)
    elif name in ('calendar-plus','calendar-plus-light','calendar-search'):
        rect((3,5),(20,21),2);line((3,10),(20,10));line((8,3),(8,7));line((15,3),(15,7))
        # cover the lower right of the calendar to give the glyph independent space.
        d.rectangle((*p((12,12)),*p((23,23))),fill=(0,0,0,0))
        if name=='calendar-search':circle(16,16,4);line((19,19),(22,22))
        else:line((17,12),(17,22));line((12,17),(22,17))
    elif name in ('camera','brand-camera'):rect((3,7),(21,20));line((6,7),(8,4),(16,4),(18,7));circle(12,13.5,3.6)
    elif name=='arrow-up-right':line((6,18),(18,6));line((9,6),(18,6),(18,15))
    elif name=='arrow-down-left':line((18,6),(6,18));line((6,9),(6,18),(15,18))
    elif name=='wallet':rect((3,5),(21,20));rect((14,10),(22,15),1);line((17,12.5),(17.1,12.5))
    elif name=='clock':circle(12,12,9);line((12,6),(12,12),(16,14))
    elif name=='available':circle(10.2,10.2,6);line((14.5,14.5),(20,20))
    elif name=='calendar':rect((3,5),(21,21));line((3,10),(21,10));line((8,3),(8,7));line((16,3),(16,7));line((8,14),(8.1,14));line((13,14),(13.1,14));line((8,18),(8.1,18))
    elif name=='quote':rect((5,2.5),(19,21.5));rect((8,5.5),(16,9),0.8);[(line((x,y),(x+.2,y))) for x in (9,15) for y in (13,17)]
    elif name=='pickup':line((3,8),(12,4),(21,8),(21,18),(12,22),(3,18),(3,8));line((3,8),(12,12),(21,8));line((12,12),(12,22));line((8,6),(17,10))
    elif name=='return':line((9,5),(3,12),(9,19));line((3,12),(16,12),(20,10),(21,6))
    elif name=='edit':line((11,4),(4,4),(4,20),(20,20),(20,13));line((10,16),(11,12),(19,4),(22,7),(14,15),(10,16));line((17,6),(20,9))
    elif name=='payment':rect((2.5,5),(21.5,19));line((3,10),(21,10));line((6,15),(10,15))
    elif name=='today':rect((5,4),(19,22));rect((8,2.5),(16,6),1.4);line((8,12),(16,12));line((8,16),(16,16));line((8,19),(13,19))
    elif name=='revenue':line((4,3),(4,20),(21,20));line((7,16),(12,11),(15,14),(21,7));line((16,7),(21,7),(21,12))
    elif name=='stock':rect((4,4),(20,20));line((4,11),(20,11));line((8,7.5),(12,7.5));line((8,15.5),(12,15.5))
    elif name=='help':circle(12,12,9);line((9,9),(10,7.5),(13,7.5),(15,9),(14,11),(12,12),(12,14));line((12,17),(12.1,17))
    elif name=='menu':line((3,11),(12,3),(21,11));line((5,10),(5,21),(10,21),(10,14),(14,14),(14,21),(19,21),(19,10))
    elif name=='incomplete':line((12,3),(22,20),(2,20),(12,3));line((12,9),(12,14));line((12,17),(12.1,17))
    elif name=='chat':line((5,20),(6,16),(4,13),(4,8),(7,4),(17,4),(20,8),(20,14),(17,18),(9,18),(5,20));line((8,9),(16,9));line((8,13),(13,13))
    elif name=='offline':line((9,3),(15,3));line((10,3),(10,10),(4,19),(5,21),(19,21),(20,19),(14,10),(14,3));line((8,15),(16,15));line((11,18),(11.1,18))
    elif name=='phone':line((6,4),(9,4),(10.5,8.5),(8.2,10.2),(10.5,13.5),(13.8,15.8),(15.5,13.5),(20,15),(20,18),(18,20),(13,19.5),(7.5,15.5),(4.5,10),(4,6),(6,4))
    elif name=='map-pin':circle(12,10,6);line((6.6,13),(12,21),(17.4,13));circle(12,10,2.2)
    elif name=='filter':line((3,5),(21,5),(14,13),(14,20),(10,18),(10,13),(3,5))
    elif name=='x':line((6,6),(18,18));line((18,6),(6,18))
    elif name=='arrow-left':line((19,12),(5,12));line((11,6),(5,12),(11,18))
    elif name=='arrow-right':line((5,12),(19,12));line((13,6),(19,12),(13,18))
    elif name=='refresh':d.arc((*p((4,4)),*p((20,20))),start=30,end=315,fill=color,width=w);line((18.2,3.2),(18.2,7.2),(14.2,7.2))
    else:raise ValueError(name)
    return image.resize((SIZE,SIZE),Image.Resampling.LANCZOS)


if __name__=='__main__':
    OUT.mkdir(parents=True,exist_ok=True)
    for name in NAMES:
        make(name).save(OUT/f'{name}.png',optimize=True)
