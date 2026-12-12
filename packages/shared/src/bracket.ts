export interface SeededEntrant {
  entryId: string;
  displayName: string;
  seed: number;
  registeredAt: string;
}

export interface GeneratedMatch {
  tempId: string;
  roundNumber: number;
  matchNumber: number;
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
  status: 'pending' | 'ready' | 'bye' | 'confirmed';
  nextMatchTempId: string | null;
  nextSlot: 'a' | 'b' | null;
}

/**
 * Generates standard tournament seed pairing order for a power-of-two bracket size.
 * For size 4 => [1, 4, 2, 3]; size 8 => [1, 8, 4, 5, 2, 7, 3, 6].
 */
export function buildDeterministicSeedOrder(bracketSize: number): number[] {
  if (bracketSize < 2 || (bracketSize & (bracketSize - 1)) !== 0) {
    throw new Error('bracketSize must be a power of 2 >= 2');
  }
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSize = order.length * 2;
    const expanded: number[] = [];
    for (const seed of order) {
      expanded.push(seed, nextSize + 1 - seed);
    }
    order = expanded;
  }
  return order;
}

export function nextPowerOfTwo(n: number): number {
  let p = 2;
  while (p < n) {
    p *= 2;
  }
  return p;
}

/**
 * Generates a deterministic single-elimination bracket with automatic Round 1 byes
 * when the number of checked-in entrants is not a power of two.
 */
export function generateSingleEliminationBracket(
  entrants: SeededEntrant[],
): {
  bracketSize: number;
  totalRounds: number;
  matches: GeneratedMatch[];
} {
  if (entrants.length < 2) {
    throw new Error('At least 2 checked-in entrants are required to generate a bracket');
  }

  const sorted = [...entrants].sort((a, b) => {
    if (a.seed !== b.seed) return a.seed - b.seed;
    if (a.registeredAt !== b.registeredAt) {
      return a.registeredAt.localeCompare(b.registeredAt);
    }
    return a.entryId.localeCompare(b.entryId);
  });

  const bracketSize = nextPowerOfTwo(sorted.length);
  const totalRounds = Math.log2(bracketSize);
  const seedOrder = buildDeterministicSeedOrder(bracketSize);

  const seedToEntry = new Map<number, SeededEntrant>();
  sorted.forEach((entrant, idx) => {
    seedToEntry.set(idx + 1, entrant);
  });

  const matchesByRound = new Map<number, GeneratedMatch[]>();
  for (let r = 1; r <= totalRounds; r++) {
    const matchCount = bracketSize / Math.pow(2, r);
    const roundMatches: GeneratedMatch[] = [];
    for (let m = 1; m <= matchCount; m++) {
      roundMatches.push({
        tempId: `r${r}-m${m}`,
        roundNumber: r,
        matchNumber: m,
        entryAId: null,
        entryBId: null,
        winnerEntryId: null,
        status: 'pending',
        nextMatchTempId: r < totalRounds ? `r${r + 1}-m${Math.ceil(m / 2)}` : null,
        nextSlot: r < totalRounds ? (m % 2 === 1 ? 'a' : 'b') : null,
      });
    }
    matchesByRound.set(r, roundMatches);
  }

  // Populate Round 1 and resolve Round 1 byes
  const round1 = matchesByRound.get(1)!;
  const matchLookup = new Map<string, GeneratedMatch>();
  for (const list of matchesByRound.values()) {
    for (const match of list) {
      matchLookup.set(match.tempId, match);
    }
  }

  for (let i = 0; i < round1.length; i++) {
    const seedA = seedOrder[i * 2];
    const seedB = seedOrder[i * 2 + 1];
    const entryA = seedToEntry.get(seedA)?.entryId ?? null;
    const entryB = seedToEntry.get(seedB)?.entryId ?? null;
    const match = round1[i];
    match.entryAId = entryA;
    match.entryBId = entryB;

    if (entryA && entryB) {
      match.status = 'ready';
    } else if (entryA || entryB) {
      const winner = entryA ?? entryB!;
      match.status = 'bye';
      match.winnerEntryId = winner;
      if (match.nextMatchTempId && match.nextSlot) {
        const nextMatch = matchLookup.get(match.nextMatchTempId)!;
        if (match.nextSlot === 'a') {
          nextMatch.entryAId = winner;
        } else {
          nextMatch.entryBId = winner;
        }
        if (nextMatch.entryAId && nextMatch.entryBId) {
          nextMatch.status = 'ready';
        }
      }
    }
  }

  const allMatches: GeneratedMatch[] = [];
  for (let r = 1; r <= totalRounds; r++) {
    allMatches.push(...matchesByRound.get(r)!);
  }

  return {
    bracketSize,
    totalRounds,
    matches: allMatches,
  };
}
