"""Create a synthetic scan from a single original grayscale raster without OCR."""
import math
from pathlib import Path

import PIL
from PIL import Image, ImageDraw, ImageFont
import reportlab
from reportlab import rl_config
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

image = Image.new("L", (720, 960), 249)
draw = ImageDraw.Draw(image)
def label(x, y, text, size, color=42):
    draw.text((x, y), text, font=ImageFont.load_default(size=size), fill=color)

label(60, 64, "FIELD NOTEBOOK", 18, 90)
label(60, 108, "A ridge in profile", 48)
label(60, 199, "Section through an imaginary landscape", 23, 75)
draw.line((60, 268, 660, 268), fill=90, width=2)
label(60, 326, "Elevation", 21)
for k in range(5):
    y = 398 + k * 66
    draw.line((84, y, 636, y), fill=209, width=1)
points = []
for x in range(84, 637):
    t = (x - 84) / 552
    height = 64 + 155 * math.sin(math.pi * t) ** 1.7 + 19 * math.sin(13 * t) + 10 * math.sin(26 * t)
    points.append((x, round(662 - height)))
draw.polygon([(84, 662), *points, (636, 662)], fill=218)
draw.line(points, fill=52, width=4)
draw.line((84, 662, 636, 662), fill=88, width=2)
label(84, 685, "West", 19)
label(590, 685, "East", 19)
draw.line((60, 789, 660, 789), fill=130, width=1)
label(60, 815, "Profile drawn for a print compatibility study.", 23)
label(60, 872, "Scale is illustrative.", 18, 93)

rl_config.useA85 = False
target = Path(__file__).with_name("scan-ridge-profile.pdf")
pdf = Canvas(str(target), pagesize=(360, 480), pageCompression=1)
pdf.setTitle("A ridge in profile")
pdf.setAuthor("")
pdf.setCreator("make-scan.py")
# The page only paints one image and needs no initial text or transform operators.
pdf._preamble = ""
pdf.drawImage(ImageReader(image), 0, 0, width=360, height=480)
pdf.showPage()
pdf.save()
print("Pillow", PIL.__version__, "ReportLab", reportlab.Version)
