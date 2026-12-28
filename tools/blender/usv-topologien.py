sc = reset()
lm = mat('label', (0.02, 0.03, 0.035), rough=1.0)
tr = mat('tr', (0.3, 0.015, 0.01), rough=1.0)  # text colours: darker, readable on the background
to = mat('to', (0.22, 0.07, 0.0), rough=1.0)
tg = mat('tg', (0.005, 0.12, 0.04), rough=1.0)
wl = mat('white', (1, 1, 1), emit=1.0)
grid = mat('grid', (0.28, 0.32, 0.36), rough=0.6)
blue = mat('blue', (0.1, 0.32, 0.65), rough=0.5)
orange = mat('orange', (0.68, 0.3, 0.02), rough=0.5)
green = mat('green', (0.04, 0.4, 0.18), rough=0.5)
bat = mat('bat', (0.55, 0.1, 0.4), rough=0.5)
ln = mat('ln', (0.15, 0.2, 0.22), rough=0.9)
red = mat('red', (0.75, 0.15, 0.12), rough=0.5)


def node(x, z, w, m, t):
    box('n', (w, 0.12, 0.2), (x, 0, z), m, bevel=0.015)
    label(t, (x, -0.07, z - 0.02), size=0.045, material=wl, align='CENTER')


def row(z, title, sub, chain, time, prot, note, tm):
    label(title, (-2.15, -0.05, z + 0.03), size=0.058, material=lm)
    label(sub, (-2.15, -0.05, z - 0.06), size=0.045, material=lm)
    x0, x1 = (-1.25, 1.2) if len(chain) > 3 else (-0.95, 1.05)
    n = len(chain)
    step = (x1 - x0) / (n - 1)
    xs = [x0 + i * step for i in range(n)]
    for i, (t, m, w) in enumerate(chain):
        node(xs[i], z, w, m, t)
        if i:
            arrow((xs[i - 1] + chain[i - 1][2] / 2 + 0.01, -0.02, z), (xs[i] - w / 2 - 0.01, -0.02, z), ln, r=0.008, head=0.045)
    label(note, ((x0 + x1) / 2, -0.05, z - 0.21), size=0.044, material=lm, align='CENTER')
    label(time, (1.5, -0.05, z + 0.03), size=0.052, material=tm)
    label(prot, (1.5, -0.05, z - 0.06), size=0.045, material=lm)


label('USV-Bauarten (IEC 62040-3): Was liegt im Normalbetrieb im Strompfad?', (0, -0.05, 2.2), size=0.068, material=lm, align='CENTER')
row(1.75, 'Offline / Standby', 'VFD', [('Netz', grid, 0.36), ('Umschalter', orange, 0.6), ('Last', blue, 0.36)],
    'Umschaltzeit ≈ 2–10 ms', 'schützt nur bei Ausfall', 'bei Ausfall: Umschalten auf Akku + Wechselrichter', tr)
row(1.1, 'Line-Interactive', 'VI', [('Netz', grid, 0.36), ('Spannungsregler', orange, 0.72), ('Last', blue, 0.36)],
    'Umschaltzeit ≈ 2–4 ms', 'gleicht auch Unter-/Überspannung aus', 'Wechselrichter läuft parallel mit, lädt den Akku und übernimmt bei Ausfall', to)
row(0.45, 'Online / Doppelwandler', 'VFI', [('Netz', grid, 0.36), ('Gleichrichter', green, 0.5), ('Akku (DC)', bat, 0.42), ('Wechselrichter', green, 0.52), ('Last', blue, 0.36)],
    'keine Umschaltzeit (0 ms)', 'Spannung + Frequenz unabhängig vom Netz', 'Akku am Gleichstrom-Zwischenkreis, ständig geladen; Bypass nur bei Störung oder Wartung', tg)
label('V = Voltage (Spannung), F = Frequency (Frequenz), D = Dependent (abhängig), I = Independent (unabhängig) – jeweils vom Netz.', (0, -0.05, -0.05), size=0.044, material=lm, align='CENTER')
label('Server und Netzwerktechnik im Rechenzentrum: meist Online-USV; Arbeitsplatz-PC: Offline oder Line-Interactive genügt oft.', (0, -0.05, -0.17), size=0.044, material=lm, align='CENTER')
camera_front((0.1, 0, 1.03), 4.85, tilt=1)
lights(0.55)
