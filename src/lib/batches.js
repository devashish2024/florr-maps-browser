import { quadBounds, unionBounds } from './spatial.js';
export const INSTANCE_FLOATS = 9;
export const MAX_BATCH_INSTANCES = 1024;

// Only consecutive compatible commands are batched. No texture-based sorting.
export function buildBatches(commands, locations, maxInstances = MAX_BATCH_INSTANCES) {
  const values = new Float32Array(commands.length * INSTANCE_FLOATS);
  const batches = [];
  let count = 0;
  for (const command of commands) {
    const location = locations.get(command.raw & 0x0fffffff);
    if (!location) continue;
    const bounds = quadBounds(command.quad,command.rotation);
    let batch = batches.at(-1);
    if (!batch || batch.page !== location.page || batch.object !== command.object || batch.count >= maxInstances) {
      batch = { page:location.page, object:command.object, first:count, count:0, bounds };
      batches.push(batch);
    } else batch.bounds = unionBounds(batch.bounds,bounds);
    const flags = command.raw >>> 29;
    values.set([...command.quad, Math.cos(command.rotation),Math.sin(command.rotation),command.opacity,location.layer,flags],count * INSTANCE_FLOATS);
    batch.count++;
    count++;
  }
  return { values: values.subarray(0,count * INSTANCE_FLOATS), batches, count };
}
