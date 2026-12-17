import { invoke, isTauri } from '@tauri-apps/api/core';

export const desktop = isTauri();
export async function call(command, args = {}) {
  if (desktop) return invoke(command, args);
  if (command === 'get_settings') return {setup_complete:false};
  throw new Error('Abre TOTK Save Studio como aplicación de escritorio para acceder a tus archivos.');
}
