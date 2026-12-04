// Deterministic seeded PRNG utilities (xorshift32 + mulberry32 + hashing)
export type Rng = () => number;

export function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rngFrom(seed: string | number): Rng {
  if (typeof seed === "number") return mulberry32(seed);
  const h = xmur3(seed);
  return mulberry32(h());
}

export function randRange(r: Rng, a: number, b: number): number {
  return a + (b - a) * r();
}

export function randInt(r: Rng, a: number, b: number): number {
  return Math.floor(randRange(r, a, b + 1));
}

export function pick<T>(r: Rng, arr: readonly T[]): T {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

// Weibull inverse CDF: realistic statistical failure distribution.
export function weibull(scale: number, shape: number, u: number): number {
  const clamped = Math.min(0.999999, Math.max(0.000001, u));
  return scale * Math.pow(-Math.log(1 - clamped), 1 / shape);
}

export function hashString(s: string): number {
  return xmur3(s)();
}