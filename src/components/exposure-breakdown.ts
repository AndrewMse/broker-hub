import type { ExposureBucket } from '../api/types.ts';

export function breakdownIsKnown(equity: number | null, leftOut: number, buckets: ExposureBucket[]) {
  return equity !== null && Number.isFinite(equity) && equity > 0 && leftOut === 0 && buckets.length > 0 &&
    buckets.every((bucket) => bucket.label.toLowerCase() !== 'unknown' && Number.isFinite(bucket.share));
}
