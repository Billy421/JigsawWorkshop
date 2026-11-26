/**
 * Checks whether a boolean URL query option (e.g. `?perf`, `?cheat`, `?cheat=1`, `?cheat=true`)
 * is enabled in the given query string.
 */
export function hasUrlOption(name: string, search: string = window.location.search): boolean {
  const params = new URLSearchParams(search);
  if (!params.has(name)) return false;
  const value = (params.get(name) ?? '').trim().toLowerCase();
  return value !== '0' && value !== 'false' && value !== 'off' && value !== 'no';
}
