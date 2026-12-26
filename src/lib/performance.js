export const development = Boolean(import.meta.env?.DEV);
// Console-only diagnostics in Vite dev. Never mounts UI or samples browser FPS.
export function publishPerformance(name, value) {
  if (!development || typeof window === 'undefined') return;
  window.__florrMapsPerf ??= {};
  window.__florrMapsPerf[name] = value;
}
