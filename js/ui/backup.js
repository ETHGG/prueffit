// Reminder to export the progress (it lives only in this browser's storage).

import { h } from './dom.js';
import { updateSettings } from '../storage.js';
import { buildProgressExport, exportFileName, hasLocalData, mergeProgress, mergeProject } from '../transfer.js';
import { backupReminder, BACKUP_SNOOZE_DAYS } from '../schedule.js';
import { addDays, todayInBerlin } from '../leitner.js';
import { downloadJson } from './files.js';
import { PROJECT_KEY, parseProjectState } from '../projectGuide.js';
import { backupLabs, hasLabsData, mergeLabs, readLabs, replaceLabs, writeLabs } from '../labs/store.js';

/** Downloads the progress file and remembers the day of the export. False if the learner closed the share sheet. */
export async function exportProgressNow(ctx) {
  if (!await downloadJson(exportFileName('fortschritt'), progressExport(ctx))) return false;
  markBackedUp(ctx);
  return true;
}

/** The export object of the current progress (since 2.6 with project checklists and grade calculator). */
export function progressExport(ctx) {
  return buildProgressExport(ctx.progress, { appVersion: ctx.version, project: storedProject(ctx), labs: storedLabs(ctx) });
}

const storedProject = (ctx) => parseProjectState(ctx.localStore?.getItem(PROJECT_KEY));
const storedLabs = (ctx) => readLabs(ctx.localStore);

/** True if an import would meet anything on this device. */
export const deviceHasData = (ctx) => hasLocalData(ctx.progress, storedProject(ctx), storedLabs(ctx));

/** What joining an import `res` (parseProgressImport) with this device would bring (for mergeSummaryText). */
export function mergeStats(ctx, res) {
  return { ...mergeProgress(ctx.progress, res.state).stats, labs: res.labs ? mergeLabs(storedLabs(ctx), res.labs).added : 0 };
}

/**
 * Takes over the parts of an import that are stored next to the progress (project data, Werkstatt).
 * Parts missing in the file stay as they are here. Returns the names of the parts that could not be stored.
 */
export function importExtras(ctx, res, merge) {
  const failed = [];
  const put = (name, write) => { try { write(); } catch { failed.push(name); } }; // storage full: the progress itself is imported anyway
  if (res.project) {
    put('Projekt-Checklisten und Notenrechner', () => ctx.localStore?.setItem(PROJECT_KEY,
      JSON.stringify(merge ? mergeProject(storedProject(ctx), res.project) : res.project)));
  }
  if (res.labs) {
    put('Werkstatt-Aufträge', () => {
      if (!backupLabs(ctx.localStore)) throw new Error('no room for the backup');
      if (!(merge ? writeLabs(ctx.localStore, mergeLabs(storedLabs(ctx), res.labs).labs) : replaceLabs(ctx.localStore, res.labs))) throw new Error('only kept in memory');
    });
  }
  return failed;
}

/** What "Ersetzen" does to this device (import by file or link). */
export const replaceNotice = (ctx, res) => `„Ersetzen“ verwirft den Stand dieses Geräts${!res.labs && hasLabsData(storedLabs(ctx)) ? ' (die Werkstatt bleibt, sie fehlt in der Sicherung)' : ''}.`;

/** Warning for the toast, or ''. */
export const extrasNotSaved = (failed) => (failed.length
  ? ` Achtung: ${failed.join(' und ')} konnten nicht gespeichert werden (Speicher voll oder gesperrt).` : '');

/** Remembers the day of a backup (file or transfer), the reminder starts again. */
export function markBackedUp(ctx) {
  const today = todayInBerlin();
  ctx.updateProgress((p) => updateSettings(p, { backup: { ...p.settings.backup, lastAt: today, snoozeUntil: null } }));
}

/** iOS Safari outside the home screen (data there can be removed after weeks without use). */
function isIosBrowserTab() {
  return typeof navigator !== 'undefined' && navigator.standalone === false;
}

/** Start-page card, or null when no reminder is due. */
export function backupCard(ctx, { rerender }) {
  const today = todayInBerlin();
  const activity = Object.keys(ctx.progress.answers).length + Object.keys(ctx.progress.cards).length
    + Object.keys(storedLabs(ctx).solved).length;
  const { due, daysSince } = backupReminder(ctx.progress.settings.backup, today, activity);
  if (!due) return null;
  return h('section', { class: 'card backup-card', 'aria-labelledby': 'backup-title' },
    h('h2', { id: 'backup-title', text: 'Fortschritt sichern' }),
    h('p', {}, daysSince === null
      ? 'Dein Fortschritt ist nur in diesem Browser gespeichert. Sichere ihn als Datei, z. B. in iCloud Drive oder auf dem PC – dann geht nichts verloren.'
      : `Deine letzte Sicherung ist ${daysSince} Tage her. Sichere deinen Fortschritt erneut als Datei.`),
    isIosBrowserTab()
      ? h('p', { class: 'muted small' }, 'Tipp: Füge PrüfFit über „Teilen → Zum Home-Bildschirm“ hinzu. Dort bleiben die Daten zuverlässiger erhalten als in einem normalen Safari-Tab.')
      : null,
    h('div', { class: 'button-row' },
      h('button', {
        type: 'button', class: 'button',
        onClick: async () => {
          if (!await exportProgressNow(ctx)) return;
          ctx.toast('Fortschritt gesichert. Wiederherstellen kannst du ihn in den Einstellungen.');
          rerender({ keepScroll: true });
        },
      }, 'Jetzt sichern'),
      h('button', {
        type: 'button', class: 'button secondary',
        onClick: () => {
          ctx.updateProgress((p) => updateSettings(p, { backup: { ...p.settings.backup, snoozeUntil: addDays(today, BACKUP_SNOOZE_DAYS) } }));
          rerender({ keepScroll: true });
        },
      }, 'Später')));
}
