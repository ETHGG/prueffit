sc = reset()
lm = mat('label', (0.02, 0.03, 0.035), rough=1.0)
to = mat('to', (0.22, 0.07, 0.0), rough=1.0)  # text colours: darker, readable on the background
tr = mat('tr', (0.3, 0.015, 0.01), rough=1.0)
wl = mat('white', (1, 1, 1), emit=1.0)
blue = mat('blue', (0.1, 0.32, 0.65), rough=0.5)
orange = mat('orange', (0.68, 0.3, 0.02), rough=0.5)
green = mat('green', (0.04, 0.4, 0.18), rough=0.5)
grey = mat('grey', (0.28, 0.32, 0.36), rough=0.6)
red = mat('red', (0.75, 0.15, 0.12), rough=0.5)
ln = mat('ln', (0.15, 0.2, 0.22), rough=0.9)
def card(x, z, w, h, m, lines, sizes=(0.062, 0.05)):
    box('c', (w, 0.2, h), (x, 0, z), m, bevel=0.015)
    n = len(lines)
    for i, t in enumerate(lines):
        s = sizes[0] if i == 0 else sizes[1]
        dz = (n - 1) * 0.06 - i * 0.12
        label(t, (x, -0.11, z + dz - s / 3), size=s, material=wl, align='CENTER')
label('Analogsignal 4–20 mA: Strom in Messwert umrechnen', (0, -0.05, 2.15), size=0.075, material=lm, align='CENTER')
x0, z0, sx, sz = -1.6, 0.55, 2.6 / 24, 1.3 / 100
leader((x0, -0.02, z0), (x0 + 2.75, -0.02, z0), ln, r=0.005)
leader((x0, -0.02, z0), (x0, -0.02, z0 + 1.4), ln, r=0.005)
for ma in (0, 4, 8, 12, 16, 20, 24):
    label('%d' % ma, (x0 + ma * sx, -0.05, z0 - 0.1), size=0.058, material=lm, align='CENTER')
label('mA', (x0 + 2.75, -0.05, z0 - 0.1), size=0.058, material=lm)
for t in (0, 25, 50, 75, 100):
    label('%d °C' % t, (x0 - 0.06, -0.05, z0 + t * sz - 0.015), size=0.058, material=lm, align='RIGHT')
leader((x0 + 4 * sx, -0.03, z0), (x0 + 20 * sx, -0.03, z0 + 100 * sz), blue, r=0.012)
leader((x0 + 12 * sx, -0.025, z0), (x0 + 12 * sx, -0.025, z0 + 50 * sz), orange, r=0.005)
leader((x0, -0.025, z0 + 50 * sz), (x0 + 12 * sx, -0.025, z0 + 50 * sz), orange, r=0.005)
label('12 mA → 50 °C', (x0 + 12 * sx + 0.08, -0.05, z0 + 50 * sz - 0.1), size=0.058, material=to)
box('dz', (4 * sx, 0.05, 1.3), (x0 + 2 * sx, 0.05, z0 + 0.65), mat('pale', (0.95, 0.85, 0.85), rough=1.0))
label('unter 4 mA:', (x0 + 2 * sx, -0.05, z0 + 1.2), size=0.058, material=tr, align='CENTER')
label('Fehler, z. B.', (x0 + 2 * sx, -0.05, z0 + 1.13), size=0.058, material=tr, align='CENTER')
label('Drahtbruch', (x0 + 2 * sx, -0.05, z0 + 1.06), size=0.058, material=tr, align='CENTER')
label('Messwert = Anfang + (I − 4 mA) ÷ 16 mA × Messbereich', (1.38, -0.05, 1.65), size=0.052, material=lm, align='CENTER')
label('= 0 °C + (12 − 4) ÷ 16 × 100 °C = 50 °C', (1.38, -0.05, 1.53), size=0.058, material=lm, align='CENTER')
label('„Lebender Nullpunkt“: 4 mA = Messanfang,', (1.38, -0.05, 1.3), size=0.058, material=lm, align='CENTER')
label('0 mA = Leitung unterbrochen.', (1.38, -0.05, 1.22), size=0.058, material=lm, align='CENTER')
label('Strom bleibt auf langen Leitungen gleich –', (1.38, -0.05, 1.05), size=0.058, material=lm, align='CENTER')
label('anders als ein 0–10-V-Signal.', (1.38, -0.05, 0.97), size=0.058, material=lm, align='CENTER')
label('Beispiel: Temperaturfühler mit Messbereich 0–100 °C', (0, -0.05, 0.2), size=0.058, material=lm, align='CENTER')
camera_front((0, 0, 1.15), 4.4, tilt=1)
lights(0.55)
