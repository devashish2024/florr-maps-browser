export const animationActive = (camera, cursorX, cursorY, targetX, targetY, fade, warpHolds) =>
  Math.abs(camera.x-camera.rx)>.01 || Math.abs(camera.y-camera.ry)>.01 || Math.abs(camera.fov-camera.fovR)>1e-6 ||
  Math.abs(cursorX-targetX)>.05 || Math.abs(cursorY-targetY)>.05 || fade>0 || warpHolds>0;

// A draw explicitly opts into another animation frame; invalidations coalesce.
export class FrameLoop {
  constructor(draw, request = callback => requestAnimationFrame(callback), cancel = id => cancelAnimationFrame(id)) {
    this.draw=draw;this.request=request;this.cancel=cancel;this.id=null;this.closed=false;
  }
  get pending() { return this.id!==null; }
  invalidate() {
    if(this.closed || this.pending) return;
    this.id=this.request(time=>{
      this.id=null;
      if(this.closed)return;
      if(this.draw(time))this.invalidate();
    });
  }
  dispose() {
    this.closed=true;
    if(this.pending)this.cancel(this.id);
    this.id=null;
  }
}
