# 캡처를 한 장으로 모아 확인: python sheet.py 출력.jpg
import sys
from PIL import Image
n=['today','learn','class','attend','campus','me'];a=Image.new('RGB',(3*330,2*690),'gray')
for i,k in enumerate(n):
    m=Image.open(f'promo/shots/{k}.png').convert('RGB');m.thumbnail((325,685));a.paste(m,(i%3*330,i//3*690))
a.save(sys.argv[1],quality=85)
