"""Regenerate the original sample ZIP and icon PNGs. Requires Pillow."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

from PIL import Image, ImageDraw

PUBLIC = Path(__file__).resolve().parents[1] / "public"


def image(size, illustration=False):
    graphic = Image.new("RGB", (512, 512), "#164d3a")
    draw = ImageDraw.Draw(graphic)
    if illustration:
        graphic = Image.new("RGB", (752, 400), "#deeddf")
        draw = ImageDraw.Draw(graphic)
        draw.arc((192, 25, 555, 378), 10, 350, fill="#47856b", width=6)
        draw.arc((103, 100, 644, 303), 100, 455, fill="#639482", width=5)
        draw.ellipse((340, 165, 413, 238), fill="#2a6950")
        draw.ellipse((508, 283, 539, 314), fill="#a57638")
        draw.ellipse((125, 135, 149, 159), fill="#a57638")
        return graphic
    color = "#edf4e4"
    draw.line([(256, 330), (256, 196), (208, 165), (146, 163), (146, 299), (202, 300), (256, 330),
               (310, 300), (366, 299), (366, 163), (304, 165), (256, 196)],
              fill=color, width=15, joint="curve")
    for y in (207, 244):
        draw.line([(164, y), (202, y + 1), (230, y + 12)], fill="#a5dcc0", width=8)
        draw.line([(282, y + 12), (310, y + 1), (348, y)], fill="#a5dcc0", width=8)
    return graphic.resize((size, size), Image.Resampling.LANCZOS)


def pdf():
    body = b"BT /F1 20 Tf 56 720 Td (Orbital mechanics practice) Tj 0 -34 Td /F1 12 Tf (A circular orbit balances gravitational acceleration.) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(body), body),
    ]
    result = b"%PDF-1.4\n"
    offsets = [0]
    for index, obj in enumerate(objects, 1):
        offsets.append(len(result))
        result += b"%d 0 obj\n%s\nendobj\n" % (index, obj)
    xref = len(result)
    result += b"xref\n0 6\n0000000000 65535 f \n"
    for offset in offsets[1:]:
        result += b"%010d 00000 n \n" % offset
    return result + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref


for name, dimension in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)]:
    image(dimension).save(PUBLIC / name)

cover = BytesIO()
image(0, True).save(cover, format="PNG")
root = "sample-orbital/"
with ZipFile(PUBLIC / "sample-course.zip", "w", ZIP_DEFLATED) as sample:
    sample.writestr(root + "index.html", """<!doctype html><html lang="en"><meta charset="utf-8">
<title>Introduction to Orbital Mechanics</title>
<link rel="canonical" href="https://example.invalid/courses/orbital/">
<meta property="og:site_name" content="OpenCourse Library Sample">
<meta name="subject" content="Physics">
<meta name="description" content="A short course about orbits and gravity.">
<meta property="og:image" content="https://example.invalid/courses/orbital/assets/cover.png">
<link rel="stylesheet" href="assets/course.css">
<main><h1>Introduction to Orbital Mechanics</h1><p>Explore how gravity shapes the motion of planets.</p>
<img src="assets/cover.png" alt="Illustration of orbit paths">
<ul><li><a href="pages/lesson/?lesson=1#circular">Lesson one</a></li>
<li><a href="/courses/orbital/pages/exercises/">Exercises</a></li>
<li><a href="https://example.invalid/courses/orbital/assets/orbits.pdf">Practice PDF</a></li>
<li><a href="https://example.org/missing-video">Online-only video</a></li>
<li><a href="unbundled.html">Missing worksheet</a></li></ul>
<p>Original demonstration course by OpenCourse Library contributors. MIT License.</p></main></html>""")
    sample.writestr(root + "pages/lesson/index.html", """<!doctype html><html lang="en"><meta charset="utf-8">
<link rel="stylesheet" href="../../assets/course.css">
<main><h1>Orbits and Gravity</h1><p>Gravity bends the trajectory of a satellite.</p>
<a href="#circular">Jump to circular orbits</a>
<h2 id="circular">Circular orbits</h2><p>In a circular orbit, acceleration points towards the center.</p>
<a href="../exercises/">Exercises</a> <a href="../../">Course home</a></main></html>""")
    sample.writestr(root + "pages/exercises/index.html", """<!doctype html><html lang="en"><meta charset="utf-8">
<link rel="stylesheet" href="../../assets/course.css">
<main><h1>Exercises</h1><p>Describe the direction of gravitational acceleration for a circular orbit.</p>
<a href="../../assets/orbits.pdf">Open exercise PDF</a></main></html>""")
    sample.writestr(root + "assets/course.css", "body{background:#eef4ef;color:#183228;font:18px/1.6 system-ui,sans-serif;margin:0}main{max-width:44rem;margin:2rem auto;padding:0 1rem}a{color:#145743}img{display:block;max-width:min(100%,28rem);height:auto;border-radius:14px}")
    sample.writestr(root + "assets/cover.png", cover.getvalue())
    sample.writestr(root + "assets/orbits.pdf", pdf())
