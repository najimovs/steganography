import { CARRIER_EXPANSION_BYTES } from '../deflate';

interface CarrierCost {
  capacity: number;
  baseGrowth: number;
  previousPayload: boolean;
}

/** Bound all prefix lengths, including the cost of clearing a previous longer message. */
export function maximumEnvelopeSize(carriers: readonly CarrierCost[], growthBudget: number): number {
  for (const stream of carriers) {
    if (stream.previousPayload) growthBudget -= Math.max(0, stream.baseGrowth);
  }
  let total = 0;
  for (const stream of carriers) {
    if (growthBudget < 0) break;
    // Restore this stream's clearing allowance since it now carries payload.
    const available = growthBudget + (stream.previousPayload ? Math.max(0, stream.baseGrowth) : 0);
    const writable = Math.max(0, Math.floor((available - stream.baseGrowth) / CARRIER_EXPANSION_BYTES));
    const count = Math.min(stream.capacity, writable);
    total += count;
    if (count < stream.capacity) break;
    const growth = Math.max(0, stream.baseGrowth + CARRIER_EXPANSION_BYTES * count);
    growthBudget = available - growth;
  }
  return total;
}
