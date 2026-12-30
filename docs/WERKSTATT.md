# Werkstatt: Aufbau und Regeln für Labore (seit 2.24)

Kleine Simulationen unter `#/werkstatt`: bauen, reparieren, frei basteln. Ein Labor `<id>` besteht aus vier Dateien, dazu Tests:

| Datei | Inhalt |
|---|---|
| `js/labs/<id>.js` | Simulation: `export const lab = { create, apply, status, goals }`, reine Funktionen ohne DOM |
| `js/ui/labs/<id>View.js` | Oberfläche: `export function mount(el, api)` → `{ update(), destroy?() }` |
| `data/labs/<id>.json` | Aufträge und Texte |
| `css/lab-<id>.css` | Aussehen, Klassen mit Vorsilbe `<id>-` (erst mit dem Labor geladen) |
| `tests/lab-<id>.test.js`, `e2e/lab-<id>.spec.js` | Fachlogik mit Grenzfällen, Bedienung im Browser |

Eingetragen wird ein Labor in `js/labs/registry.js` (`LABS`; was dort fehlt, ist unsichtbar) und in `sw.js` (`ASSETS`).
Den Rahmen (Auftrag, Ziele, Rückgängig, Neu starten, Hilfe, Auflösung, Speichern) macht `js/ui/labs/labsView.js`.

## Simulation
- `create(task, seed)` → `{ state, vars, solution }`: Startzustand, Werte für `{platzhalter}` in den Texten, Aktionen, die den Auftrag lösen. Zufall nur aus `createSeededRandom(seed)`; jede Variante muss am Anfang ungelöst und mit `solution` lösbar sein.
- `apply(state, action)` → neuer Zustand; bei unbekannten, unmöglichen oder wirkungslosen Aktionen **dasselbe** Objekt `state`. Nie werfen, nie `state` verändern. Aktionen sind kleines JSON `{ type, … }`; gespeichert wird nur Seed + Aktionsliste. `apply` prüft alle Werte selbst (sie können aus einer defekten Sicherung stammen).
- `merge: 'name'` in der Aktion: Wiederholungen direkt hintereinander ersetzen sich (Schieberegler, Zahlenfeld). Eine solche Aktion setzt einen Wert, sie ändert ihn nicht relativ.
- `status(state, task, vars)` → was gerade passiert: `{ id, kind: 'bad'|'warn'|'ok', text, why }`. `text` = sichtbare Folge bzw. Meldung der Leute, `why` = warum. Beim Reparieren zeigt der Rahmen `why` der Fehler, die schon am Anfang da waren, erst nach der Lösung. Entsteht eine Meldung erst später und würde ihr `why` die eingebaute Ursache verraten, gibt das Labor zusätzlich `veiled` mit; das zeigt der Rahmen bis zur Lösung an seiner Stelle. Optional: `causes(state)` → Meldungen im selben Format, die der Rahmen beim Reparieren erst nach der Lösung zeigt. `id` bleibt gleich, solange es derselbe Fehler ist; `text` darf die Ursache nicht verraten.
- Meldungen, Reaktionen von Personen und Ziele dürfen sich nie widersprechen: Zustimmung nur, wenn keine Vorgabe verletzt ist; „gelöst“ nur ohne rote Meldung; eine Beschwerde behauptet nur, was gerade stimmt; ein Rat ist im aktuellen Zustand ausführbar. Jedes Labor prüft das mit Zufallszuständen.
- `goals(state, task, vars)` → `{ id, text, ok }`; gelöst, wenn alle `ok` sind. Geprüft wird das Ergebnis, nicht der Weg. Im freien Modus `[]`.

## Auftrag in der JSON-Datei
```json
{ "lab": "netzwerk", "simplifications": ["…"], "tasks": [
  { "id": "netz-b1", "mode": "bauen", "level": 1, "topic": "netzwerke.subnetting", "title": "…", "brief": "Text mit {platzhalter}",
    "hints": ["Denkanstoß", "konkreter Hinweis", "Lösung mit Erklärung"], "debrief": { "problem": "…", "why": "…", "exam": "…" }, "scene": "…" } ] }
```
`mode`: `bauen`, `reparieren`, `frei` (ohne `level`, `hints`, `debrief`). `level`: 1 ganz einfach, 2 mittel, 3 Prüfungsniveau. Texte im Markdown-Teilumfang der Lernzettel. Die Reihenfolge in der Datei ist die Reihenfolge der Vorschläge; der erste Auftrag erklärt die Bedienung in unter zwei Minuten. `simplifications`: Text oder `{ "topic", "text" }`, wenn der Punkt nur Aufträge dieses Themas betrifft. Weitere Felder (`scene`, `fault` …) wertet nur das Labor aus. Ein Beruf sieht nur Aufträge, deren `topic` er hat; jeder Beruf, der das Labor sieht, braucht auch eine freie Szene.

## Oberfläche
- `api`: `state` (immer der aktuelle), `act(aktion)` → `true`, wenn sich etwas geändert hat, `false` ohne Wirkung, `null` bei vollem Protokoll (der Rahmen sagt es selbst), `task`, `vars`, `mode`, `isDone`, `say(text, mitNeuigkeiten)` (Screenreader; mit `true` bleiben die Meldungen des letzten Schritts dahinter stehen), `toast(text)`. Nach jeder Änderung ruft der Rahmen `update()` auf, auch nach Rückgängig und Neu starten; danach muss alles Sichtbare zum Zustand passen, auch Rückmeldungen und zugeklappte Teile.
- Bausteine in `js/ui/labs/kit.js`: `s()` und `svgButton()` für SVG, `redraw()` (behält Fokus über `id`/`data-key`), `numberField()`, `selectField()`, `choiceField()`, `intoSight()` (holt die Antwort auf einen Tipp ins Bild), `watchPress()` (was von selbst läuft, wartet, solange gedrückt wird). Den zweiten Tipp eines Doppeltipps fängt die App in der Werkstatt und auf dem Weg hinein und hinaus ab, wenn inzwischen etwas anderes unter dem Finger liegt (`guardSecondTap()` in `js/ui/dom.js`); dafür braucht jedes Bedienelement `id`, `data-key` oder einen eindeutigen Namen.
- iPhone zuerst (390 px, auch 320 px): Tippflächen ≥ 44 px, Schrift in Eingaben ≥ 16 px, Text im SVG am Handy ≥ 11 px, kein waagerechtes Scrollen der Seite. Verbinden und Verschieben auch durch Antippen, alles auch per Tastatur. Kein Hover nötig, `touch-action` so, dass die Seite scrollbar bleibt.
- Nur die Farbvariablen aus `css/styles.css` (hell/dunkel). Zustände nie nur über Farbe zeigen (Zeichen, Text, Strichart).
- Kein `innerHTML`, kein `alert/confirm/prompt`, keine Hash-Links innerhalb des Labors, relative Pfade.

## Prüfen
```bash
npx vitest run tests/labs.test.js -t netzwerk   # alle Aufträge mit je 200 Varianten
npx vitest run tests/lab-netzwerk.test.js
# eigener Port, damit mehrere Arbeitskopien gleichzeitig testen können:
E2E_PORT=8081 PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node node_modules/playwright/cli.js test -c scripts/offline/playwright-port.config.js e2e/lab-netzwerk.spec.js --project=iphone-13-dark-chromium
```
`#/werkstatt/<labor>/<auftrag>?seed=5` öffnet eine feste Variante. Ist der Auftrag schon mit anderen Werten angefangen, bleibt der angefangene Stand.
