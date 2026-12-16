# public/icons/icon-192.png, icon-512.png 생성(단색 배경 + "TM"). 결과 PNG는 커밋되어 있으므로 아이콘을 바꿀 때만 실행한다.
from PIL import Image, ImageDraw, ImageFont
import os

BG, FG = (24, 27, 34), (240, 180, 76)
out = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
os.makedirs(out, exist_ok=True)
for size in (192, 512):
    img = Image.new('RGB', (size, size), BG)
    font = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', int(size * 0.5))
    d = ImageDraw.Draw(img)
    d.text((size / 2, size / 2), 'TM', font=font, fill=FG, anchor='mm')
    img.save(os.path.join(out, f'icon-{size}.png'))
