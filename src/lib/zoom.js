export const clampZoom = (value, min, max) => Math.max(min, Math.min(max, value));
export const zoomToSlider = (value, min, max) => max <= min ? 0 : Math.log(clampZoom(value,min,max)/min) / Math.log(max/min);
export const sliderToZoom = (value, min, max) => min * Math.pow(max/min, Math.max(0, Math.min(1,value)));
export function setCameraZoom(state, value, instant = false) {
  const zoom = clampZoom(value,state.minZoom || .0001,state.maxZoom || 10);
  state.camera.fov = zoom;
  if (instant) state.camera.fovR = zoom;
  state.invalidate?.();
  return zoom;
}
