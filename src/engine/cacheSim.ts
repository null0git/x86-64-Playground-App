import { MemAccessEvent } from './types';

export type ReplacementPolicy = 'lru' | 'fifo';

export interface CacheConfig {
  l1SizeBytes: number;
  lineSizeBytes: number;
  l1Assoc: number;
  l2Enabled: boolean;
  l2SizeBytes: number;
  l2Assoc: number;
  tlbEntries: number;
  pageSizeBytes: number;
  policy: ReplacementPolicy;
}

export interface CacheLevelStats {
  name: string;
  sets: number;
  ways: number;
  accesses: number;
  hits: number;
  misses: number;
  compulsoryMisses: number;
  conflictMisses: number;
  hitRate: number;
}

export interface LineMissHotspot {
  line: number;
  accesses: number;
  l1Misses: number;
  l2Misses: number;
  tlbMisses: number;
}

export interface CacheSimResult {
  l1: CacheLevelStats;
  l2: CacheLevelStats | null;
  tlb: {
    entries: number;
    pageSizeBytes: number;
    accesses: number;
    hits: number;
    misses: number;
    hitRate: number;
  };
  totalAccesses: number;
  hotLines: LineMissHotspot[];
}

export const DEFAULT_CACHE_CONFIG: CacheConfig = {
  l1SizeBytes: 1024,
  lineSizeBytes: 64,
  l1Assoc: 2,
  l2Enabled: true,
  l2SizeBytes: 4096,
  l2Assoc: 4,
  tlbEntries: 16,
  pageSizeBytes: 4096,
  policy: 'lru',
};

interface CacheLine {
  valid: boolean;
  tag: bigint;
  lastUsed: number;
  insertedAt: number;
}

function createCache(name: string, totalBytes: number, lineSize: number, ways: number) {
  const safeLine = Math.max(8, lineSize);
  const safeWays = Math.max(1, ways);
  const numLines = Math.max(safeWays, Math.floor(totalBytes / safeLine));
  const numSets = Math.max(1, Math.floor(numLines / safeWays));
  const sets: CacheLine[][] = Array.from({ length: numSets }, () =>
    Array.from({ length: safeWays }, () => ({ valid: false, tag: 0n, lastUsed: 0, insertedAt: 0 })),
  );
  const seenBlocks = new Set<string>();
  const stats: CacheLevelStats = {
    name,
    sets: numSets,
    ways: safeWays,
    accesses: 0,
    hits: 0,
    misses: 0,
    compulsoryMisses: 0,
    conflictMisses: 0,
    hitRate: 0,
  };

  function access(addr: bigint, tick: number, policy: ReplacementPolicy): boolean {
    stats.accesses++;
    const blockAddr = addr / BigInt(safeLine);
    const setIdx = Number(blockAddr % BigInt(numSets));
    const tag = blockAddr / BigInt(numSets);
    const set = sets[setIdx];

    for (let i = 0; i < set.length; i++) {
      if (set[i].valid && set[i].tag === tag) {
        stats.hits++;
        set[i].lastUsed = tick;
        return true;
      }
    }

    stats.misses++;
    const blockKey = blockAddr.toString(16);
    if (!seenBlocks.has(blockKey)) {
      seenBlocks.add(blockKey);
      stats.compulsoryMisses++;
    } else {
      stats.conflictMisses++;
    }

    let victimIdx = set.findIndex((l) => !l.valid);
    if (victimIdx === -1) {
      victimIdx = 0;
      for (let i = 1; i < set.length; i++) {
        if (policy === 'lru') {
          if (set[i].lastUsed < set[victimIdx].lastUsed) victimIdx = i;
        } else {
          if (set[i].insertedAt < set[victimIdx].insertedAt) victimIdx = i;
        }
      }
    }
    set[victimIdx] = { valid: true, tag, lastUsed: tick, insertedAt: tick };
    return false;
  }

  return { access, stats };
}

export function simulateCacheAndTlb(
  accesses: MemAccessEvent[],
  config: CacheConfig,
): CacheSimResult {
  const l1 = createCache('L1 Data', config.l1SizeBytes, config.lineSizeBytes, config.l1Assoc);
  const l2 = config.l2Enabled
    ? createCache('L2 Unified', config.l2SizeBytes, config.lineSizeBytes, config.l2Assoc)
    : null;

  const tlbSlots: { vpn: bigint; lastUsed: number; insertedAt: number }[] = [];
  let tlbHits = 0;
  let tlbMisses = 0;
  const pageSz = BigInt(Math.max(256, config.pageSizeBytes));

  const byLine = new Map<number, LineMissHotspot>();

  for (let i = 0; i < accesses.length; i++) {
    const ev = accesses[i];
    const l1Hit = l1.access(ev.addr, i, config.policy);
    let l2Miss = false;
    if (!l1Hit && l2) {
      const l2Hit = l2.access(ev.addr, i, config.policy);
      l2Miss = !l2Hit;
    }

    // TLB lookup (fully associative)
    const vpn = ev.addr / pageSz;
    const tlbIdx = tlbSlots.findIndex((s) => s.vpn === vpn);
    let tlbMiss = false;
    if (tlbIdx >= 0) {
      tlbHits++;
      tlbSlots[tlbIdx].lastUsed = i;
    } else {
      tlbMisses++;
      tlbMiss = true;
      if (tlbSlots.length < Math.max(1, config.tlbEntries)) {
        tlbSlots.push({ vpn, lastUsed: i, insertedAt: i });
      } else {
        let victim = 0;
        for (let j = 1; j < tlbSlots.length; j++) {
          if (config.policy === 'lru') {
            if (tlbSlots[j].lastUsed < tlbSlots[victim].lastUsed) victim = j;
          } else {
            if (tlbSlots[j].insertedAt < tlbSlots[victim].insertedAt) victim = j;
          }
        }
        tlbSlots[victim] = { vpn, lastUsed: i, insertedAt: i };
      }
    }

    if (ev.line > 0) {
      let row = byLine.get(ev.line);
      if (!row) {
        row = { line: ev.line, accesses: 0, l1Misses: 0, l2Misses: 0, tlbMisses: 0 };
        byLine.set(ev.line, row);
      }
      row.accesses++;
      if (!l1Hit) row.l1Misses++;
      if (l2Miss) row.l2Misses++;
      if (tlbMiss) row.tlbMisses++;
    }
  }

  l1.stats.hitRate = l1.stats.accesses > 0 ? (l1.stats.hits / l1.stats.accesses) * 100 : 0;
  if (l2) {
    l2.stats.hitRate = l2.stats.accesses > 0 ? (l2.stats.hits / l2.stats.accesses) * 100 : 0;
  }

  const hotLines = Array.from(byLine.values())
    .sort((a, b) => b.l1Misses - a.l1Misses || b.accesses - a.accesses)
    .slice(0, 10);

  return {
    l1: l1.stats,
    l2: l2 ? l2.stats : null,
    tlb: {
      entries: config.tlbEntries,
      pageSizeBytes: config.pageSizeBytes,
      accesses: accesses.length,
      hits: tlbHits,
      misses: tlbMisses,
      hitRate: accesses.length > 0 ? (tlbHits / accesses.length) * 100 : 0,
    },
    totalAccesses: accesses.length,
    hotLines,
  };
}
