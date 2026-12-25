export type KpiTier = 'good' | 'average' | 'bad' | 'none';

export function kpiTextClass(tier: KpiTier): string {
  if (tier === 'good') return 'text-emerald-400';
  if (tier === 'average') return 'text-sky-400';
  if (tier === 'bad') return 'text-rose-400';
  return 'text-slate-400';
}

export function kpiHexColor(tier: KpiTier): string {
  if (tier === 'good') return '#10b981';
  if (tier === 'average') return '#1197e2';
  if (tier === 'bad') return '#f43f5e';
  return '#64748b';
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
  if (ddR >= -3) return 'good';
  if (ddR >= -7) return 'average';
  return 'bad';
}

export function pValueTier(pValue: number | null, meanR: number): KpiTier {
  if (pValue === null || Number.isNaN(pValue)) return 'none';
  if (meanR <= 0) return 'bad';
  if (pValue < 0.05) return 'good';
  return 'average';
}
