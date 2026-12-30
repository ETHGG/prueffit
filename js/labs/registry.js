// Labs of the "Werkstatt" (since 2.24). Only finished labs are listed here: what is not in LABS is
// invisible in the app. The logic module, the view and the content file of a lab share its id and are
// loaded when the lab is opened (js/labs/<id>.js, js/ui/labs/<id>View.js, data/labs/<id>.json).

/**
 * `textWithout`: description for jobs without a topic of the lab, they must not be promised its tasks.
 * `topics`: topics whose notes and quiz questions link to the lab (every task topic is among them).
 */
export const LABS = Object.freeze([
  {
    id: 'netzwerk', short: 'Netzwerk', title: 'Netzwerk-Labor', icon: '🌐',
    text: 'Geräte verkabeln, IP-Adressen und VLANs einstellen, mit ping und tracert auf Fehlersuche gehen.',
    topics: ['netzwerke.subnetting', 'netzwerke.dienste', 'netzwerke.vlan', 'netzwerke.routing', 'netzwerke.osi', 'vernetzung.diagnose'],
  },
  {
    id: 'speicher', short: 'Speicher und Backup', title: 'Speicher- und Backup-Labor', icon: '💾',
    text: 'RAID aus Platten bauen, Platten im Betrieb ziehen, Sicherungen planen und nach dem Ernstfall zurückspielen.',
    textWithout: { 'hardware.raid': 'Sicherungen planen und nach dem Ernstfall zurückspielen.' },
    topics: ['hardware.raid', 'sicherheit.backup'],
  },
  {
    id: 'systemhaus', short: 'Systemhaus', title: 'Systemhaus-Labor', icon: '🧮',
    text: 'Angebote kalkulieren, Lieferanten vergleichen und die Firma über die Gewinnschwelle bringen.',
    topics: ['wirtschaft.kalkulation', 'wirtschaft.nutzwert', 'wirtschaft.klr', 'wirtschaft.beschaffung'],
  },
  {
    id: 'projekt', short: 'Projekt', title: 'Projekt-Labor', icon: '📅',
    text: 'Netzpläne bauen, den kritischen Pfad finden und ein verspätetes Projekt retten.',
    topics: ['projekt.planung', 'projekt.risiko'],
  },
  {
    id: 'rechte', short: 'Rechte', title: 'Rechte-Labor', icon: '🔑',
    text: 'Benutzer, Gruppen, Freigabe- und NTFS-Rechte einrichten, ausprobieren und herausfinden, warum jemand nicht in den Ordner kommt oder zu viel sieht.',
    topics: ['netzwerke.verzeichnisdienst', 'sicherheit.schutzziele'],
  },
  {
    id: 'firewall', short: 'Firewall', title: 'Firewall-Labor', icon: '🧱',
    text: 'Regeln anlegen und sortieren, Testpakete durchschicken und sehen, welche Regel greift.',
    topics: ['sicherheit.netzsicherheit'],
  },
]);

export const LAB_ROUTE = 'werkstatt';

export const labById = (id) => LABS.find((l) => l.id === id) ?? null;

/** Labs with at least one topic of the learner's catalog. */
export function labsForTopics(topicIds) {
  const set = topicIds instanceof Set ? topicIds : new Set(topicIds);
  return LABS.filter((l) => l.topics.some((t) => set.has(t)));
}

/** Description that only promises what the job gets to see. */
export const labText = (lab, topicIds) => Object.entries(lab.textWithout ?? {}).find(([topic]) => !topicIds.has(topic))?.[1] ?? lab.text;

/** First lab about a topic, or null. */
export const labForTopic = (topic) => LABS.find((l) => l.topics.includes(topic)) ?? null;
