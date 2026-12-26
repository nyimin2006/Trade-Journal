import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import type { UserSettings } from '../types/trade';
import {
  fetchLiveRiskFreeRateWithStatus,
  readCachedRiskFreeRate,
  shouldApplyLiveRiskFreeRate,
  type LiveRiskFreeRate,
} from '../utils/riskFreeRate';

interface UseRiskFreeRateParams {
  riskFreeRateAuto: boolean | undefined;
  riskFreeRatePct: number | undefined;
  settingsRef: MutableRefObject<UserSettings>;
  onApplyRate: (next: UserSettings) => void;
}

export function useRiskFreeRate({
  riskFreeRateAuto,
  riskFreeRatePct,
  settingsRef,
  onApplyRate,
}: UseRiskFreeRateParams) {
  const [liveFedRate, setLiveFedRate] = useState<LiveRiskFreeRate | null>(() =>
    readCachedRiskFreeRate(),
  );
  const [fedRateError, setFedRateError] = useState<string | null>(null);
  const [fedRateWarningDismissed, setFedRateWarningDismissed] = useState(false);
  const [retryingFedRate, setRetryingFedRate] = useState(false);

  useEffect(() => {
    if (riskFreeRateAuto === false) {
      setFedRateError(null);
      setFedRateWarningDismissed(false);
      return;
    }
    let cancelled = false;
    void fetchLiveRiskFreeRateWithStatus().then((res) => {
      if (cancelled) return;
      setFedRateError(res.error);
      if (res.error) setFedRateWarningDismissed(false);
      if (!res.rate) return;
      setLiveFedRate(res.rate);
      const cur = settingsRef.current;
      const nextPct = shouldApplyLiveRiskFreeRate(
        cur.riskFreeRateAuto,
        cur.riskFreeRatePct,
        res.rate,
      );
      if (nextPct !== null) {
        onApplyRate({
          ...cur,
          riskFreeRatePct: nextPct,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [riskFreeRateAuto, settingsRef, onApplyRate]);

  useEffect(() => {
    const cur = settingsRef.current;
    const nextPct = shouldApplyLiveRiskFreeRate(
      cur.riskFreeRateAuto,
      cur.riskFreeRatePct,
      liveFedRate,
    );
    if (nextPct !== null) {
      onApplyRate({
        ...cur,
        riskFreeRatePct: nextPct,
      });
    }
  }, [riskFreeRateAuto, riskFreeRatePct, liveFedRate, settingsRef, onApplyRate]);

  const handleRefreshRiskFreeRate = useCallback(async () => {
    setRetryingFedRate(true);
    try {
      const res = await fetchLiveRiskFreeRateWithStatus({ force: true });
      setFedRateError(res.error);
      if (!res.error) setFedRateWarningDismissed(false);
      if (res.rate) {
        setLiveFedRate(res.rate);
        const cur = settingsRef.current;
        if (cur.riskFreeRateAuto !== false) {
          onApplyRate({
            ...cur,
            riskFreeRatePct: res.rate.ratePct,
          });
        }
      }
      return res.rate;
    } finally {
      setRetryingFedRate(false);
    }
  }, [settingsRef, onApplyRate]);

  return {
    liveFedRate,
    fedRateError,
    fedRateWarningDismissed,
    setFedRateWarningDismissed,
    retryingFedRate,
    handleRefreshRiskFreeRate,
  };
}
