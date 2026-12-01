sc = reset()
lm = mat('label', (0.02, 0.03, 0.035), rough=1.0)
wl = mat('white', (1, 1, 1), emit=1.0)
host = mat('host', (0.1, 0.3, 0.65), rough=0.5)
sw = mat('sw', (0.8, 0.4, 0.05), rough=0.5)
srv = mat('srv', (0.25, 0.27, 0.3), metal=0.3, rough=0.4)
ca = mat('ca', (0.55, 0.1, 0.4), rough=0.5)
q = mat('q', (0.1, 0.4, 0.8), rough=0.4)
a = mat('a', (0.1, 0.5, 0.25), rough=0.4)
cert = mat('cert', (0.75, 0.45, 0.02), rough=0.4)
tl = mat('timeline', (0.55, 0.58, 0.62), rough=0.6)
X = 1.55
cols = {'S': (-X, host, 'Supplicant\n(Laptop, Client-Zertifikat)'), 'A': (0.0, sw, 'Authenticator\n(Access Point / Switch)'), 'R': (X, srv, 'Authentication Server\n(RADIUS, Server-Zertifikat)')}
TOP = 1.6
for x, m, t in cols.values():
    box('n', (1.2, 0.3, 0.32), (x, 0, TOP), m, bevel=0.015)
    label(t, (x, -0.16, TOP + 0.03), size=0.05, material=wl, align='CENTER')
    if x == 0.0:
        # gaps where the labels of steps 3 and 4 cross the authenticator's lifeline
        cuts = [TOP - 0.17, 0.765, 0.675, 0.515, 0.425, -0.22]
        for k in range(0, len(cuts), 2):
            leader((x, 0, cuts[k]), (x, 0, cuts[k + 1]), tl, r=0.007)
    else:
        leader((x, 0, TOP - 0.17), (x, 0, -0.22), tl, r=0.007)
box('ca', (1.2, 0.3, 0.2), (0, 0, 2.16), ca, bevel=0.015)
label('Firmen-CA (PKI)', (0, -0.16, 2.14), size=0.05, material=wl, align='CENTER')
for s in (-1, 1):
    arrow((s * 0.62, -0.03, 2.12), (s * (X - 0.15), -0.03, 1.78), cert, r=0.009, head=0.05)
    label('stellt aus', (s * 1.2, -0.06, 2.0), size=0.045, material=lm, align='CENTER')
steps = [('S', 'A', q, '1  EAPOL-Start, Identität'),
         ('A', 'R', q, '2  RADIUS Access-Request (EAP darin)'),
         ('R', 'S', cert, '3  Server-Zertifikat – der Client prüft es gegen die CA (Name, Gültigkeit)'),
         ('S', 'R', cert, '4  Client-Zertifikat + Signatur – der Server prüft CA und Sperrstatus'),
         ('R', 'A', a, '5  Access-Accept + Schlüsselmaterial'),
         ('S', 'A', a, '6  WLAN: 4-Way-Handshake, dann Zugang frei')]
for i, (f, t, m, txt) in enumerate(steps):
    z = 1.15 - i * 0.25
    xf, xt = cols[f][0], cols[t][0]
    s = 1 if xt > xf else -1
    arrow((xf + s * 0.02, -0.03, z), (xt - s * 0.02, -0.03, z), m, r=0.011, head=0.06)
    if i == 5:
        arrow((xt - s * 0.02, -0.03, z), (xf + s * 0.02, -0.03, z), m, r=0.011, head=0.06)
    label(txt, ((xf + xt) / 2, -0.06, z + 0.05), size=0.046, material=lm, align='CENTER')
label('EAP-TLS: Beide Seiten weisen sich mit einem Zertifikat aus (gegenseitige Authentisierung) – kein Passwort, das abgefangen werden kann.', (0, -0.06, -0.36), size=0.044, material=lm, align='CENTER')
label('Alle EAP-Nachrichten laufen über den Authenticator (Client – Authenticator: EAPOL, Authenticator – Server: RADIUS).', (0, -0.06, -0.48), size=0.044, material=lm, align='CENTER')
label('Am Switch entfällt der 4-Way-Handshake: nach EAP-Success wird der Port freigegeben. Variante mit Passwort: PEAP/EAP-TTLS (nur Server-Zertifikat).', (0, -0.06, -0.6), size=0.044, material=lm, align='CENTER')
camera_front((0, 0, 0.84), 4.75, tilt=2)
lights(0.55)
