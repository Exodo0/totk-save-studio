export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const icon = (name, className = '') => `<svg aria-hidden="true" class="${className}"><use href="#i-${name}"/></svg>`;
export function formatPlaytime(seconds) {
  if (seconds == null) return '—';
  return `${Math.floor(seconds / 3600)} h ${String(Math.floor(seconds / 60) % 60).padStart(2, '0')} m`;
}
export function formatSaveDate(date, modifiedMs) {
  if (!date) return modifiedMs ? `${new Date(modifiedMs).toLocaleString((window.StudioI18n?.region || 'en-US'), { dateStyle: 'medium', timeStyle: 'short' })}` : '—';
  // Caption fields represent the game's wall clock, not a UTC timestamp.
  const wallClock = new Date(date.year, date.month - 1, date.day, date.hour, date.minute);
  return wallClock.toLocaleString((window.StudioI18n?.region || 'en-US'), { dateStyle: 'medium', timeStyle: 'short' });
}
export const slotType = slot => window.StudioI18n?.t(slot.caption.autosave === true ? 'Automatic' : slot.caption.autosave === false ? 'Manual' : 'Saves') || '—';
export const matchesFilter = (slot, filter) => filter === 'all' || (filter === 'auto' ? slot.caption.autosave === true : slot.caption.autosave === false);
export const equalBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
