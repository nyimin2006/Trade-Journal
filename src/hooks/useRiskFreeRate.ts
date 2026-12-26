import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import type { UserSettings } from '../types/trade';
import {
  fetchLiveRiskFreeRateWithStatus,
  readCachedRiskFreeRate,
  type LiveRiskFreeRate,
} from '../utils/riskFreeRate';

interface UseRiskFreeRateParams {
  riskFreeRateAuto: boolean | undefined;
  settingsRef: MutableRefObject<UserSettings>;
  onApplyRate: (next: UserSettings) => void;
}

export function useRiskFreeRate({
  riskFreeRateAuto,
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
      if (
        cur.riskFreeRateAuto !== false &&
        Math.abs((cur.riskFreeRatePct ?? 4.14) - res.rate.ratePct) > 1e-6
      ) {
        onApplyRate({
          ...cur,
          riskFreeRatePct: res.rate.ratePct,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [riskFreeRateAuto, settingsRef, onApplyRate]);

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
