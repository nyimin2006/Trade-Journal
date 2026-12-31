export type KpiTier = 'good' | 'average' | 'bad' | 'none';

export function kpiTextClass(tier: KpiTier): string {
  if (tier === 'good') return 'text-emerald-400';
  if (tier === 'average') return 'text-sky-400';
  if (tier === 'bad') return 'text-rose-400';
  return 'text-slate-400';
}

export function kpiHexColor(tier: KpiTier, isLight = false): string {
  if (tier === 'good') return isLight ? '#047857' : '#34d399';
  if (tier === 'average') return isLight ? '#0369a1' : '#38bdf8';
  if (tier === 'bad') return isLight ? '#be123c' : '#fb7185';
  return isLight ? '#5e5d57' : '#94a3b8';
}

export function kpiBarClass(tier: KpiTier): string {
  if (tier === 'good') return 'bg-emerald-400';
  if (tier === 'average') return 'bg-sky-400';
  if (tier === 'bad') return 'bg-rose-400';
  return 'bg-slate-400';
}

export function kpiBadgeBoxClass(tier: KpiTier): string {
  if (tier === 'good') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
  if (tier === 'average') return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
  if (tier === 'bad') return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  return 'border-slate-700 bg-slate-800/40 text-slate-400';
}

export function higherIsBetterTier(
  val: number | null | undefined,
  goodMin: number,
  avgMin: number,
): KpiTier {
  if (val === null || val === undefined || Number.isNaN(val)) return 'none';
  if (val === Infinity || val >= goodMin) return 'good';
  if (val >= avgMin) return 'average';
  return 'bad';
}

export function lowerIsBetterTier(
  val: number | null | undefined,
  goodMax: number,
  avgMax: number,
): KpiTier {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'none';
  if (val <= goodMax) return 'good';
  if (val <= avgMax) return 'average';
  return 'bad';
}

export function netRTier(
  val: number | null | undefined,
  closedCount: number,
): KpiTier {
  if (closedCount <= 0 || val === null || val === undefined || Number.isNaN(val)) {
    return 'none';
  }
  if (val > 1e-9) return 'good';
  if (Math.abs(val) <= 1e-9) return 'average';
  return 'bad';
}

export function winExclBeTier(
  winRate: number | null,
  breakEven: number | null,
): KpiTier {
  if (winRate === null || Number.isNaN(winRate)) return 'none';
  if (breakEven === null) return winRate > 0 ? 'good' : 'bad';
  if (winRate >= breakEven + 5) return 'good';
  if (winRate >= breakEven) return 'average';
  return 'bad';
}

export function drawdownRTier(ddR: number, closedCount: number): KpiTier {
  if (closedCount <= 0 || !Number.isFinite(ddR)) return 'none';
  return 'bad';
}

export function pValueTier(pValue: number | null, meanR: number): KpiTier {
  if (pValue === null || Number.isNaN(pValue)) return 'none';
  if (meanR <= 0) return 'bad';
  if (pValue < 0.05) return 'good';
  return 'average';
}
