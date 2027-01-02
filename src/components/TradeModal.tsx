import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  ClipboardPaste,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { TradeChartSlot, type ChartSlotTarget } from './TradeChartSlot';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';
import { ConfirmDialog } from './ConfirmDialog';
import {
  computeTrailingSlGrowthR,
  normalizeRiskPct,
  round2,
} from '../utils/quantMath';
import { formatSignedR } from '../utils/formatters';
import {
  clampText,
  DB_MAX_EXTERNAL_URL_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_PAIR_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from '../lib/dbLimits';
import {
  evaluateCandidateTradeGuardrails,
  evaluateTradeGuardrailImpact,
} from '../utils/guardrails';
import {
  ALL_LIVE_ACCOUNTS_ID,
  DEFAULT_PAIRS,
  DEFAULT_TAGS,
  EMPTY_M1_CHARTS,
  TRADE_GRADES,
  type AttachmentSlot,
  type ChartSlide,
  type M1ChartsTuple,
  type OperatingMode,
  type SessionType,
  type SetupType,
  type Trade,
  type TradeAttachment,
  type TradeDirection,
  type TradeGrade,
  type TradeStatus,
  type TradingAccount,
  type UserSettings,
} from '../types/trade';
import {
  extractR2KeyFromSignedUrl,
  isR2SignedUrl,
} from '../lib/r2Media';
import {
  buildChartSlides,
  compressImageToBase64Jpeg,
  isCloudRef,
  sanitizeChartSource,
} from '../utils/image';
import { extractDateKey, formatFixed } from '../utils/quantMath';
import { getSetupLabel } from '../utils/settings';
import { detectSessionFromLocalDateTime } from '../utils/marketSessions';

interface TradeModalProps {
  initialTrade?: Trade | null;
  slotStatuses?: Partial<Record<AttachmentSlot, TradeAttachment['uploadStatus']>>;
  lightboxOpen?: boolean;
  scopedTrades?: Trade[];
  allTrades?: Trade[];
  guardrailOverrideConfirmed?: boolean;
  settings: UserSettings;
  activeMode: OperatingMode;
  activeAccountId: string | null;
  accounts: TradingAccount[];
  onSave: (
    trade: Omit<Trade, 'id'>,
    existingId?: number,
    options?: { guardrailOverride?: boolean },
  ) => Promise<void>;
  onClose: () => void;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
}

type PasteTarget = 'm15' | 0 | 1 | 2 | 3 | 4 | null;

function getCurrentLocalDateTime(): string {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function toDateTimeLocalValue(raw?: string): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return getCurrentLocalDateTime();
  const hasExplicitTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  const dtMatch = !hasExplicitTz
    ? trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/)
    : null;
  if (dtMatch) {
    return `${dtMatch[1]}T${dtMatch[2]}`;
  }
  const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[1]}T00:00`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const local = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }
  return getCurrentLocalDateTime();
}

export function TradeModal({
  initialTrade,
  slotStatuses,
  lightboxOpen = false,
  scopedTrades,
  allTrades,
  guardrailOverrideConfirmed = false,
  settings,
  activeMode,
  activeAccountId,
  accounts,
  onSave,
  onClose,
  onOpenLightbox,
}: TradeModalProps) {
  const isEditing = Boolean(initialTrade?.id);
  const tradeMode: OperatingMode = initialTrade?.mode ?? activeMode;
  const selectableAccounts = accounts.filter(
    (a) =>
      !a.deletedAt && (!a.isArchived || a.id === initialTrade?.accountId),
  );
  const nonArchivedAccounts = selectableAccounts.filter((a) => !a.isArchived);
  const defaultLiveAccountId =
    tradeMode === 'live_account'
      ? initialTrade?.accountId &&
        selectableAccounts.some((a) => a.id === initialTrade.accountId)
        ? initialTrade.accountId
        : activeAccountId &&
            activeAccountId !== ALL_LIVE_ACCOUNTS_ID &&
            nonArchivedAccounts.some((a) => a.id === activeAccountId)
          ? activeAccountId
          : nonArchivedAccounts[0]?.id ?? selectableAccounts[0]?.id ?? ''
      : '';

  const [accountId, setAccountId] = useState<string>(defaultLiveAccountId);
  const [initialDateTime] = useState(() =>
    toDateTimeLocalValue(initialTrade?.dateTime),
  );
  const [dateTime, setDateTime] = useState(initialDateTime);
  const [closedAt, setClosedAt] = useState<string>(() =>
    initialTrade && initialTrade.status !== 'Running' && initialTrade.closedAt
      ? toDateTimeLocalValue(initialTrade.closedAt)
      : '',
  );
  const [pair, setPair] = useState(initialTrade?.pair ?? 'XAUUSD');
  const [direction, setDirection] = useState<TradeDirection>(
    initialTrade?.direction ?? 'Long',
  );
  const [session, setSession] = useState<SessionType>(
    () =>
      initialTrade?.session ??
      detectSessionFromLocalDateTime(initialDateTime).session,
  );
  const manualSessionOverrideRef = useRef(Boolean(initialTrade));
  const nycInfo = detectSessionFromLocalDateTime(dateTime);
  const [setup, setSetup] = useState<SetupType>(
    initialTrade?.setup ?? 'Setup 1',
  );
  const [grade, setGrade] = useState<TradeGrade | undefined>(
    initialTrade?.grade,
  );
  const [followedRules, setFollowedRules] = useState<boolean>(
    initialTrade?.id
      ? initialTrade.followedRules
      : guardrailOverrideConfirmed
        ? false
        : initialTrade?.followedRules ?? true,
  );
  const [overrideGuardrail, setOverrideGuardrail] = useState<boolean>(
    Boolean(guardrailOverrideConfirmed),
  );
  const [checklist, setChecklist] = useState<Record<string, boolean>>(() => {
    const base: Record<string, boolean> = {};
    settings.checklistRules.forEach((rule) => {
      if (initialTrade?.checklist && rule in initialTrade.checklist) {
        base[rule] = Boolean(initialTrade.checklist[rule]);
      } else {
        base[rule] = false;
      }
    });
    if (initialTrade?.checklist) {
      Object.entries(initialTrade.checklist).forEach(([k, v]) => {
        if (!(k in base)) base[k] = Boolean(v);
      });
    }
    return base;
  });
  const partialTriggerR =
    settings.partialTriggerR > 0 ? settings.partialTriggerR : 3;
  const isLegacyCustomTrade = Boolean(
    initialTrade &&
      ((initialTrade.status === 'Trailing SL' &&
        initialTrade.closedRR === undefined) ||
        (initialTrade.status === 'TP Hit' &&
          Math.abs(initialTrade.actualGrowthR - partialTriggerR) > 1e-6) ||
        (initialTrade.status === 'BE Hit' &&
          Math.abs(initialTrade.actualGrowthR) > 1e-6) ||
        (initialTrade.status === 'SL Hit' &&
          Math.abs(initialTrade.actualGrowthR + 1) > 1e-6)),
  );
  const [showCustomOverride, setShowCustomOverride] =
    useState<boolean>(isLegacyCustomTrade);
  const [aimedRRStr, setAimedRRStr] = useState<string>(
    initialTrade ? String(initialTrade.aimedRR) : String(partialTriggerR),
  );
  const [closedRRStr, setClosedRRStr] = useState<string>(
    initialTrade?.closedRR !== undefined ? String(initialTrade.closedRR) : '',
  );
  const [status, setStatus] = useState<TradeStatus>(
    initialTrade?.status ?? 'Running',
  );
  const [reached3R, setReached3R] = useState<boolean>(
    initialTrade?.reached3R ?? false,
  );
  const [actualGrowthStr, setActualGrowthStr] = useState<string>(
    initialTrade ? String(initialTrade.actualGrowthR) : '0',
  );
  const [m15Chart, setM15Chart] = useState<string>(
    initialTrade?.m15Chart ?? '',
  );
  const [m1Charts, setM1Charts] = useState<M1ChartsTuple>(
    initialTrade?.m1Charts
      ? ([...initialTrade.m1Charts] as M1ChartsTuple)
      : ([...EMPTY_M1_CHARTS] as M1ChartsTuple),
  );
  const [notes, setNotes] = useState<string>(initialTrade?.notes ?? '');
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [tags, setTags] = useState<string[]>(initialTrade?.tags ?? []);
  const [customTagInput, setCustomTagInput] = useState('');
  const [activeSlot, setActiveSlot] = useState<PasteTarget>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [submitError, setSubmitError] = useState('');
  const [pasteNotice, setPasteNotice] = useState('');
  const [failedSlots, setFailedSlots] = useState<Record<string, boolean>>({});
  const [replaceUrlDrafts, setReplaceUrlDrafts] = useState<
    Record<string, string>
  >({});
  const manual3ROverrideRef = useRef(
    Boolean(
      isEditing &&
        initialTrade &&
        (initialTrade.status === 'Trailing SL' ||
          (initialTrade.status === 'TP Hit' &&
            initialTrade.reached3R !==
              (initialTrade.aimedRR >= settings.partialTriggerR)) ||
          ((initialTrade.status === 'BE Hit' ||
            initialTrade.status === 'Running' ||
            initialTrade.status === 'SL Hit') &&
            initialTrade.reached3R)),
    ),
  );
  const autoEnabled3RByGrowthRef = useRef(false);
  const forcedRuleBreakByGuardrailRef = useRef(
    Boolean(!initialTrade?.id && guardrailOverrideConfirmed),
  );
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const lightboxOpenRef = useRef(lightboxOpen);
  lightboxOpenRef.current = lightboxOpen;
  useDialogFocus(dialogRef, true);
  const guardrailScopeKey = `${tradeMode === 'live_account' ? accountId : 'rr'}|${extractDateKey(dateTime)}`;
  const prevGuardrailScopeRef = useRef(guardrailScopeKey);
  useEffect(() => {
    if (prevGuardrailScopeRef.current !== guardrailScopeKey) {
      prevGuardrailScopeRef.current = guardrailScopeKey;
      setOverrideGuardrail(false);
    }
  }, [guardrailScopeKey]);
  const activeSlotRef = useRef<PasteTarget>(null);
  const m15ChartRef = useRef<string>(initialTrade?.m15Chart ?? '');
  const m1ChartsRef = useRef<M1ChartsTuple>(
    initialTrade?.m1Charts
      ? ([...initialTrade.m1Charts] as M1ChartsTuple)
      : ([...EMPTY_M1_CHARTS] as M1ChartsTuple),
  );
  activeSlotRef.current = activeSlot;

  const isValidSignedNumber = (val: string, maxAbs = 999999.99): boolean => {
    const s = val.trim();
    if (s === '') return true;
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return false;
    const n = Number(s);
    return Number.isFinite(n) && Math.abs(n) <= maxAbs;
  };
  const activeGuardrailBreaches = !isEditing
    ? allTrades
      ? evaluateCandidateTradeGuardrails(
          allTrades,
          settings,
          {
            mode: tradeMode,
            accountId: tradeMode === 'live_account' ? accountId : null,
            dateTime,
          },
          { activeMode, activeAccountId },
          initialTrade?.id,
        )
      : evaluateTradeGuardrailImpact(
          scopedTrades ?? [],
          settings,
          dateTime,
          initialTrade?.id,
        )
    : [];
  const forceRuleBreak =
    activeGuardrailBreaches.length > 0 && overrideGuardrail;
  const guardrailBlocked =
    activeGuardrailBreaches.length > 0 && !overrideGuardrail;
  useEffect(() => {
    if (
      activeGuardrailBreaches.length === 0 &&
      forcedRuleBreakByGuardrailRef.current
    ) {
      forcedRuleBreakByGuardrailRef.current = false;
      setFollowedRules(true);
    }
  }, [guardrailScopeKey, activeGuardrailBreaches.length]);
  const isActualGrowthValid =
    isValidSignedNumber(actualGrowthStr) &&
    (status === 'Running' || actualGrowthStr.trim() !== '');
  const isClosedRRValid = isValidSignedNumber(closedRRStr);
  const isAimedRRValid =
    isValidSignedNumber(aimedRRStr) &&
    (aimedRRStr.trim() === '' || Number(aimedRRStr) >= 0);

  const parsedActualR = parseFloat(actualGrowthStr) || 0;
  const rawPct = parsedActualR * normalizeRiskPct(settings.riskPercentPerTrade);
  const equivalentPct = formatFixed(Math.abs(rawPct) < 1e-9 ? 0 : rawPct);

  const handleAimedRRChange = (val: string) => {
    setAimedRRStr(val);
  };

  const handleActualGrowthChange = (val: string) => {
    setActualGrowthStr(val);
    const num = parseFloat(val);
    if (
      !manual3ROverrideRef.current &&
      status !== 'Trailing SL' &&
      status !== 'SL Hit' &&
      Number.isFinite(num) &&
      num >= partialTriggerR
    ) {
      if (!reached3R) {
        autoEnabled3RByGrowthRef.current = true;
        setReached3R(true);
      }
    } else if (
      Number.isFinite(num) &&
      num < partialTriggerR &&
      !manual3ROverrideRef.current &&
      autoEnabled3RByGrowthRef.current &&
      (status === 'Running' || status === 'TP Hit' || status === 'BE Hit')
    ) {
      autoEnabled3RByGrowthRef.current = false;
      setReached3R(false);
    }
  };

  const handleTrailingExitChange = (val: string) => {
    setClosedRRStr(val);
    const trimmed = val.trim();
    if (trimmed === '') {
      setActualGrowthStr('');
      if (settings.partialClosePct >= 100 || settings.partialClosePct <= 0) {
        setReached3R(false);
      }
      return;
    }
    if (!isValidSignedNumber(val)) return;
    const exitR = Number(trimmed);
    if (settings.partialClosePct >= 100 || settings.partialClosePct <= 0) {
      setReached3R(exitR >= partialTriggerR);
      setActualGrowthStr(String(round2(exitR)));
    } else {
      setActualGrowthStr(
        String(
          computeTrailingSlGrowthR(
            exitR,
            reached3R,
            partialTriggerR,
            settings.partialClosePct,
          ),
        ),
      );
    }
  };

  const assignChartToSlot = (
    target: Exclude<PasteTarget, null>,
    value: string,
    opts?: { preserveReplaceDraft?: boolean },
  ) => {
    setFailedSlots((prev) => {
      if (!prev[String(target)]) return prev;
      return { ...prev, [String(target)]: false };
    });
    if (!opts?.preserveReplaceDraft) {
      setReplaceUrlDrafts((prev) => {
        if (!prev[String(target)]) return prev;
        return { ...prev, [String(target)]: '' };
      });
    }
    if (target === 'm15') {
      m15ChartRef.current = value;
      setM15Chart(value);
    } else {
      const nextRef = [...m1ChartsRef.current] as M1ChartsTuple;
      nextRef[target] = value;
      m1ChartsRef.current = nextRef;
      setM1Charts(nextRef);
    }
  };

  const handleFileUpload = async (
    target: Exclude<PasteTarget, null>,
    file: File | undefined,
  ) => {
    if (!file) return;
    try {
      const compressed = await compressImageToBase64Jpeg(file);
      assignChartToSlot(target, compressed);
    } catch {
      setPasteNotice('Could not process image file.');
    }
  };

  // Smart Ctrl+V paste handler
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      if (lightboxOpenRef.current || !isTopmostDialog(dialogRef.current)) return;
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLInputElement &&
          activeEl.type !== 'file' &&
          activeEl.type !== 'button')
      ) {
        // Do not interfere with normal text pasting in Notes or URL/number inputs
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (!file) return;

          try {
            const compressed = await compressImageToBase64Jpeg(file);
            const targetSlot = activeSlotRef.current;
            if (targetSlot !== null) {
              assignChartToSlot(targetSlot, compressed);
              setPasteNotice(
                targetSlot === 'm15'
                  ? 'Pasted into M15 Chart'
                  : `Pasted into 1M #${targetSlot + 1}`,
              );
            } else if (!m15ChartRef.current.trim()) {
              assignChartToSlot('m15', compressed);
              setPasteNotice('Pasted into M15 Chart');
            } else {
              const emptyIdx = m1ChartsRef.current.findIndex((c) => !c.trim());
              if (emptyIdx !== -1) {
                assignChartToSlot(emptyIdx as 0 | 1 | 2 | 3 | 4, compressed);
                setPasteNotice(`Pasted into 1M #${emptyIdx + 1}`);
              } else {
                setPasteNotice('All chart slots are full. Clear a slot first.');
              }
            }
          } catch {
            setPasteNotice('Failed to compress pasted image.');
          }
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const currentFormSnapshot = JSON.stringify({
    accountId,
    dateTime,
    closedAt,
    pair,
    direction,
    session,
    setup,
    grade: grade ?? '',
    followedRules,
    checklist,
    aimedRRStr,
    closedRRStr,
    status,
    reached3R,
    actualGrowthStr,
    m15Chart,
    m1Charts,
    notes,
    tags,
    customTagInput,
    replaceUrlDrafts: Object.values(replaceUrlDrafts).filter((v) => v.trim()),
  });
  const initialSnapshotRef = useRef<string | null>(null);
  if (initialSnapshotRef.current === null) {
    initialSnapshotRef.current = currentFormSnapshot;
  }
  const hasUnsavedChanges = currentFormSnapshot !== initialSnapshotRef.current;

  useEffect(() => {
    if (!initialTrade) return;
    const shouldRefreshChartUrl = (current: string, incoming: string): boolean => {
      if (!incoming || isCloudRef(incoming)) return false;
      if (isCloudRef(current)) return true;
      if (isR2SignedUrl(current) && isR2SignedUrl(incoming) && current !== incoming) {
        const curKey = extractR2KeyFromSignedUrl(current);
        const nextKey = extractR2KeyFromSignedUrl(incoming);
        return Boolean(curKey && curKey === nextKey);
      }
      return false;
    };
    const incomingM15 = initialTrade.m15Chart ?? '';
    const incomingM1 = initialTrade.m1Charts ?? ([...EMPTY_M1_CHARTS] as M1ChartsTuple);
    let changedM15 = false;
    if (shouldRefreshChartUrl(m15ChartRef.current, incomingM15)) {
      changedM15 = true;
      assignChartToSlot('m15', incomingM15, { preserveReplaceDraft: true });
    }
    const hydratedM1Indices: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      if (shouldRefreshChartUrl(m1ChartsRef.current[i], incomingM1[i])) {
        hydratedM1Indices.push(i);
        assignChartToSlot(i as 0 | 1 | 2 | 3 | 4, incomingM1[i], {
          preserveReplaceDraft: true,
        });
      }
    }
    if ((changedM15 || hydratedM1Indices.length > 0) && initialSnapshotRef.current) {
      try {
        const parsed = JSON.parse(initialSnapshotRef.current) as Record<
          string,
          unknown
        >;
        if (changedM15) parsed.m15Chart = incomingM15;
        if (hydratedM1Indices.length > 0) {
          const baseM1 = Array.isArray(parsed.m1Charts)
            ? [...(parsed.m1Charts as string[])]
            : [...EMPTY_M1_CHARTS];
          for (const idx of hydratedM1Indices) {
            baseM1[idx] = incomingM1[idx];
          }
          parsed.m1Charts = baseM1;
        }
        initialSnapshotRef.current = JSON.stringify(parsed);
      } catch {
        // Ignore snapshot update failure
      }
    }
  }, [initialTrade?.m15Chart, initialTrade?.m1Charts]);

  const handleRequestClose = () => {
    if (saving) return;
    if (hasUnsavedChanges) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || lightboxOpenRef.current) return;
      if (!isTopmostDialog(dialogRef.current)) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'SELECT' ||
        (target instanceof HTMLInputElement && target.hasAttribute('list'))
      ) {
        return;
      }
      e.stopPropagation();
      if (saving) return;
      if (hasUnsavedChanges) {
        setDiscardConfirmOpen(true);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, hasUnsavedChanges, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    setSubmitError('');
    if (guardrailBlocked) {
      setSubmitError(
        'Risk guardrail breached. Acknowledge the rule-break override below to log this trade.',
      );
      return;
    }
    if (tradeMode === 'live_account' && !accountId) {
      setSubmitError('Please select a live account before saving.');
      return;
    }
    if (
      !isActualGrowthValid ||
      !isClosedRRValid ||
      !isAimedRRValid
    ) {
      setSubmitError('Please enter valid numeric values before saving.');
      return;
    }
    if (Object.values(replaceUrlDrafts).some((v) => v.trim())) {
      setSubmitError(
        'A replacement chart URL was typed but not applied. Press Enter / Use, or clear it before saving.',
      );
      return;
    }
    const cleanM15 = m15Chart.trim();
    const sanitizedM15 = cleanM15 ? sanitizeChartSource(cleanM15) : '';
    if (cleanM15 && !sanitizedM15) {
      setSubmitError(
        `Chart links must be valid http:// or https:// URLs (up to ${DB_MAX_EXTERNAL_URL_LEN} characters).`,
      );
      return;
    }
    const cleanM1s = m1Charts.map((c) => c.trim());
    const sanitizedM1s = cleanM1s.map((c) => (c ? sanitizeChartSource(c) : ''));
    if (cleanM1s.some((c, i) => Boolean(c) && !sanitizedM1s[i])) {
      setSubmitError(
        `Chart links must be valid http:// or https:// URLs (up to ${DB_MAX_EXTERNAL_URL_LEN} characters).`,
      );
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const cleanedChecklist =
        Object.values(checklist).some(Boolean)
          ? Object.fromEntries(
              Object.keys(checklist).map((r) => [r, Boolean(checklist[r])]),
            )
          : undefined;
      const pendingTag = clampText(customTagInput.trim(), DB_MAX_TAG_LEN);
      const finalTags = (
        pendingTag && !tags.includes(pendingTag) ? [...tags, pendingTag] : tags
      ).slice(0, DB_MAX_TAGS_COUNT);
      const finalGrade =
        pendingTag === 'A+ Setup' && finalTags.includes('A+ Setup')
          ? 'A+'
          : grade;

      await onSave(
        {
          mode: tradeMode,
          accountId: tradeMode === 'live_account' ? accountId : null,
          dateTime,
          closedAt:
            status === 'Running' || !closedAt.trim()
              ? undefined
              : closedAt.trim(),
          pair: clampText(pair.trim().toUpperCase() || 'XAUUSD', DB_MAX_PAIR_LEN),
          direction,
          session,
          setup,
          grade: finalGrade,
          followedRules: forceRuleBreak ? false : followedRules,
          checklist: cleanedChecklist,
          aimedRR: Math.max(0, round2(parseFloat(aimedRRStr) || 0)),
          closedRR:
            closedRRStr.trim() !== '' && Number.isFinite(parseFloat(closedRRStr))
              ? round2(parseFloat(closedRRStr))
              : undefined,
          reached3R,
          status,
          actualGrowthR: round2(parseFloat(actualGrowthStr) || 0),
          m15Chart: sanitizedM15,
          m1Charts: sanitizedM1s as M1ChartsTuple,
          marketCondition: initialTrade?.marketCondition || undefined,
          htfBias: initialTrade?.htfBias || undefined,
          liquidityState: initialTrade?.liquidityState || undefined,
          marketStructure: initialTrade?.marketStructure || undefined,
          newsImpact: initialTrade?.newsImpact || undefined,
          tags: finalTags.length > 0 ? finalTags : undefined,
          notes: clampText(notes.trim(), DB_MAX_NOTE_LEN),
        },
        initialTrade?.id,
        { guardrailOverride: overrideGuardrail },
      );
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Failed to save trade.',
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const slides = buildChartSlides({ m15Chart, m1Charts });

  const renderChartSlot = (
    label: string,
    target: Exclude<PasteTarget, null>,
    value: string,
  ) => {
    const attSlot: AttachmentSlot =
      target === 'm15' ? 'm15' : (`m1_${target}` as AttachmentSlot);
    const initialSlotVal = (
      target === 'm15'
        ? initialTrade?.m15Chart ?? ''
        : initialTrade?.m1Charts?.[target] ?? ''
    ).trim();

    return (
      <TradeChartSlot
        key={String(target)}
        label={label}
        target={target as ChartSlotTarget}
        value={value}
        isFocused={activeSlot === target}
        isEditing={isEditing}
        uploadStatus={slotStatuses?.[attSlot]}
        initialSlotVal={initialSlotVal}
        slides={slides}
        failed={Boolean(failedSlots[String(target)])}
        replaceUrlDraft={replaceUrlDrafts[String(target)] ?? ''}
        onFocusSlot={(t) => setActiveSlot(t)}
        onAssignChart={(t, v) => assignChartToSlot(t, v)}
        onFileUpload={(t, f) => void handleFileUpload(t, f)}
        onOpenLightbox={onOpenLightbox}
        onMarkFailed={(t) =>
          setFailedSlots((prev) => ({ ...prev, [String(t)]: true }))
        }
        onReplaceDraftChange={(t, draft) =>
          setReplaceUrlDrafts((prev) => ({ ...prev, [String(t)]: draft }))
        }
        onPasteNotice={(msg) => setPasteNotice(msg)}
      />
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-5 no-print"
      {...useBackdropClose(handleRequestClose)}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#101013] shadow-2xl outline-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 id="trade-modal-title" className="text-base font-bold text-white sm:text-lg">
              {isEditing ? 'Edit / Review Trade' : 'Log New Trade'}
            </h2>
            <p className="text-xs text-slate-400">
              Press <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200">Ctrl+V</kbd> anywhere outside text inputs to paste chart screenshots.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={saving}
            onClick={handleRequestClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Row 1: Date, Pair, Direction, Session, Setup */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <label
                htmlFor="trade-datetime"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Date &amp; Time
              </label>
              <input
                id="trade-datetime"
                type="datetime-local"
                required
                value={dateTime}
                onChange={(e) => {
                  const nextDt = e.target.value;
                  setDateTime(nextDt);
                  if (!manualSessionOverrideRef.current && nextDt) {
                    setSession(detectSessionFromLocalDateTime(nextDt).session);
                  }
                }}
                className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-xs text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div className="lg:col-span-2">
              <label
                htmlFor="trade-pair"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Trading Pair
              </label>
              <input
                id="trade-pair"
                type="text"
                list="pair-suggestions"
                required
                maxLength={DB_MAX_PAIR_LEN}
                value={pair}
                onChange={(e) => setPair(e.target.value)}
                placeholder="e.g. XAUUSD"
                className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-xs font-semibold uppercase text-white outline-none focus:border-cyan-500"
              />
              <datalist id="pair-suggestions">
                {DEFAULT_PAIRS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>

            <div className="lg:col-span-2">
              <label
                id="trade-direction-label"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Direction
              </label>
              <div
                role="group"
                aria-labelledby="trade-direction-label"
                className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-700 bg-[#08080a] p-1"
              >
                {(['Long', 'Short'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    aria-pressed={direction === dir}
                    onClick={() => setDirection(dir)}
                    className={`rounded-md py-1.5 text-xs font-semibold transition ${
                      direction === dir
                        ? dir === 'Long'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-2">
              <div className="mb-1.5 flex items-center justify-between gap-1">
                <span
                  id="trade-session-label"
                  className="text-xs font-medium text-slate-300"
                >
                  Session
                </span>
                <span
                  title="Local trade time converted to New York (NYC) time"
                  className="tabular-nums text-[10px] font-medium text-slate-400"
                >
                  NYC {nycInfo.nycTime}
                </span>
              </div>
              <div
                role="group"
                aria-labelledby="trade-session-label"
                className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700 bg-[#08080a] p-1"
              >
                {(session === 'Asia' || session === 'Sydney'
                  ? (['London', 'NY', session] as const)
                  : (['London', 'NY'] as const)
                ).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={session === s}
                    onClick={() => {
                      manualSessionOverrideRef.current = true;
                      setSession(s);
                    }}
                    className={`rounded-md py-1 text-[11px] font-semibold transition ${
                      session === s
                        ? s === 'London'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : s === 'NY'
                            ? 'bg-blue-500/20 text-blue-300'
                            : s === 'Asia'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-teal-500/20 text-teal-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label
                id="trade-setup-label"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Setup Type
              </label>
              <div
                role="group"
                aria-labelledby="trade-setup-label"
                className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-700 bg-[#08080a] p-1"
              >
                {(['Setup 1', 'Setup 2', 'Setup 3'] as const).map((st) => {
                  const label = getSetupLabel(st, settings);
                  return (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={setup === st}
                      title={label}
                      onClick={() => setSetup(st)}
                      className={`truncate rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                        setup === st
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Mode & Account Context Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#222228] bg-[#08080a] px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  tradeMode === 'live_account'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-cyan-500/15 text-cyan-300'
                }`}
              >
                {tradeMode === 'live_account' ? 'Live Account Mode' : 'R:R Mode'}
              </span>
              <span className="text-slate-400">
                R-multiple recording (no monetary balances or order prices required)
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              Fixed Rule:{' '}
              <strong className="text-slate-200">
                SL -1R · BE 0R · TP +{partialTriggerR}R
              </strong>
            </span>
          </div>

          {/* Row 1b: Live Account (if Live Mode) & Execution Grade */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {tradeMode === 'live_account' && (
              <div>
                <label
                  htmlFor="trade-live-account"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Live Trading Account
                </label>
                {selectableAccounts.length === 0 ? (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    No active Live Accounts. Create one in Live Accounts -&gt; Manage Accounts first.
                  </div>
                ) : (
                  <select
                    id="trade-live-account"
                    required
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-xs font-medium text-white outline-none focus:border-cyan-500"
                  >
                    {selectableAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                        {acc.isArchived ? ' (Archived)' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div>
              <label
                id="trade-grade-label"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Execution Grade (Optional)
              </label>
              <div
                role="group"
                aria-labelledby="trade-grade-label"
                className="grid grid-cols-4 gap-1.5 rounded-lg border border-slate-700 bg-[#08080a] p-1 sm:max-w-xs"
              >
                {TRADE_GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={grade === g}
                    onClick={() => {
                      const nextGrade = grade === g ? undefined : g;
                      setGrade(nextGrade);
                      setTags((prev) => {
                        if (nextGrade === 'A+') {
                          return prev.includes('A+ Setup') ||
                            prev.length >= DB_MAX_TAGS_COUNT
                            ? prev
                            : [...prev, 'A+ Setup'];
                        }
                        return prev.filter((t) => t !== 'A+ Setup');
                      });
                    }}
                    className={`rounded-md py-1.5 text-xs font-bold transition ${
                      grade === g
                        ? g === 'A+'
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : g === 'A'
                            ? 'bg-cyan-500/25 text-cyan-300'
                            : g === 'B'
                              ? 'bg-amber-500/25 text-amber-300'
                              : 'bg-rose-500/25 text-rose-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Row 2: Strict 3R Outcome Selector + Followed Rules */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-9">
              <span
                id="trade-outcome-label"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Trade Outcome
              </span>
              <div
                role="group"
                aria-labelledby="trade-outcome-label"
                className="grid grid-cols-2 gap-2 sm:grid-cols-5"
              >
                {(
                  [
                    {
                      id: 'Running',
                      label: 'Running',
                      sub: '0R',
                      activeClass:
                        'border-blue-500/50 bg-blue-500/15 text-blue-300',
                    },
                    {
                      id: 'TP Hit',
                      label: 'TP Hit',
                      sub: `+${partialTriggerR}R`,
                      activeClass:
                        'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
                    },
                    {
                      id: 'Trailing SL',
                      label: 'Trailing SL',
                      sub: 'Custom R',
                      activeClass:
                        'border-sky-500/50 bg-sky-500/15 text-sky-300',
                    },
                    {
                      id: 'BE Hit',
                      label: 'BE Hit',
                      sub: '0R',
                      activeClass:
                        'border-amber-500/50 bg-amber-500/15 text-amber-300',
                    },
                    {
                      id: 'SL Hit',
                      label: 'SL Hit',
                      sub: '-1R',
                      activeClass:
                        'border-rose-500/50 bg-rose-500/15 text-rose-300',
                    },
                  ] as const
                ).map((opt) => {
                  const active = status === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        autoEnabled3RByGrowthRef.current = false;
                        manual3ROverrideRef.current = false;
                        if (opt.id === 'Trailing SL') {
                          if (status === 'Trailing SL') return;
                          setStatus('Trailing SL');
                          setAimedRRStr(String(partialTriggerR));
                          if (initialTrade?.status === 'Trailing SL') {
                            setClosedRRStr(
                              initialTrade.closedRR !== undefined
                                ? String(initialTrade.closedRR)
                                : '',
                            );
                            setActualGrowthStr(
                              String(initialTrade.actualGrowthR),
                            );
                            setReached3R(initialTrade.reached3R);
                          } else {
                            setClosedRRStr('');
                            setActualGrowthStr('');
                            setReached3R(false);
                          }
                          return;
                        }
                        setStatus(opt.id);
                        setClosedRRStr('');
                        setAimedRRStr(String(partialTriggerR));
                        if (opt.id === 'TP Hit') {
                          setReached3R(true);
                          setActualGrowthStr(String(partialTriggerR));
                        } else if (opt.id === 'SL Hit') {
                          setReached3R(false);
                          setActualGrowthStr('-1');
                        } else {
                          setReached3R(false);
                          setActualGrowthStr('0');
                          if (opt.id === 'Running') {
                            setClosedAt('');
                          }
                        }
                      }}
                      className={`flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                        active
                          ? opt.activeClass
                          : 'border-[#222228] bg-[#08080a] text-slate-400 hover:border-[#2c2c34] hover:text-slate-200'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="tabular-nums text-[10px] opacity-90">
                        {opt.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-3">
              <label
                id="trade-followed-rules-label"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Followed Rules?
              </label>
              <button
                type="button"
                aria-labelledby="trade-followed-rules-label"
                aria-pressed={followedRules && !forceRuleBreak}
                disabled={forceRuleBreak}
                title={
                  forceRuleBreak
                    ? 'Locked to No when overriding an active risk guardrail'
                    : undefined
                }
                onClick={() => {
                  if (!forceRuleBreak) {
                    forcedRuleBreakByGuardrailRef.current = false;
                    setFollowedRules((prev) => !prev);
                  }
                }}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-70 ${
                  followedRules && !forceRuleBreak
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                }`}
              >
                {followedRules && !forceRuleBreak ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Yes</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>No</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Pre-Trade Rule Checklist */}
          {settings.checklistRules.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span
                  id="trade-checklist-label"
                  className="text-xs font-semibold text-slate-300"
                >
                  Pre-Trade Rule Checklist
                </span>
                <span className="text-[11px] text-slate-400">
                  {
                    settings.checklistRules.filter((r) => Boolean(checklist[r]))
                      .length
                  }{' '}
                  / {settings.checklistRules.length} verified (all checked sets Rules: Yes)
                </span>
              </div>
              <div
                role="group"
                aria-labelledby="trade-checklist-label"
                className="flex flex-wrap gap-2"
              >
                {settings.checklistRules.map((rule) => {
                  const checked = Boolean(checklist[rule]);
                  return (
                    <button
                      key={rule}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => {
                        const nextChecklist = {
                          ...checklist,
                          [rule]: !checked,
                        };
                        setChecklist(nextChecklist);
                        const allChecked = settings.checklistRules.every((r) =>
                          Boolean(nextChecklist[r]),
                        );
                        if (allChecked && !forceRuleBreak) {
                          setFollowedRules(true);
                        } else if (checked || forceRuleBreak) {
                          setFollowedRules(false);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        checked
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-700 bg-[#101013] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Square className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      )}
                      <span>{rule}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Row 3: Realized Result + Legacy Override */}
          <div className="space-y-3 rounded-xl border border-[#222228] bg-[#08080a] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-slate-400">
                  Realized Result:
                </span>
                <span
                  className={`tabular-nums rounded-md px-2.5 py-1 text-xs font-bold ${
                    status === 'Trailing SL' && actualGrowthStr.trim() === ''
                      ? 'bg-slate-800 text-slate-400'
                      : parsedActualR > 0
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : parsedActualR < 0
                          ? 'bg-rose-500/15 text-rose-400'
                          : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {status === 'Trailing SL' && actualGrowthStr.trim() === ''
                    ? 'Enter exit R'
                    : `${formatSignedR(parsedActualR)} (${Number(equivalentPct) > 0 ? '+' : ''}${equivalentPct}%)`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowCustomOverride((v) => !v)}
                className="text-[11px] font-medium text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
              >
                {showCustomOverride
                  ? 'Hide Legacy / Custom R Override'
                  : 'Legacy / Custom R Override'}
              </button>
            </div>

            {status === 'Trailing SL' && (
              <div className="grid grid-cols-1 gap-3 border-t border-[#222228] pt-3 sm:grid-cols-2 sm:items-end">
                <div>
                  <label
                    htmlFor="trade-trailing-exit-r"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Trailing SL Exit (R)
                  </label>
                  <input
                    id="trade-trailing-exit-r"
                    type="text"
                    inputMode="decimal"
                    value={closedRRStr}
                    onChange={(e) => handleTrailingExitChange(e.target.value)}
                    placeholder="e.g. 1.5, -0.5, or 4.2"
                    className="tabular-nums w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-1.5 text-xs font-semibold text-white outline-none focus:border-cyan-500"
                  />
                </div>
                {settings.partialClosePct > 0 &&
                  settings.partialClosePct < 100 && (
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#222228] bg-[#101013] px-3 py-1.5 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={reached3R}
                        onChange={(e) => {
                          const next = e.target.checked;
                          manual3ROverrideRef.current = true;
                          setReached3R(next);
                          if (
                            closedRRStr.trim() !== '' &&
                            isValidSignedNumber(closedRRStr)
                          ) {
                            setActualGrowthStr(
                              String(
                                computeTrailingSlGrowthR(
                                  Number(closedRRStr.trim()),
                                  next,
                                  partialTriggerR,
                                  settings.partialClosePct,
                                ),
                              ),
                            );
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-600 bg-[#08080a] text-cyan-500"
                      />
                      <span>
                        Took {settings.partialClosePct}% partial at{' '}
                        {partialTriggerR}R
                      </span>
                    </label>
                  )}
              </div>
            )}

            {showCustomOverride && (
              <div className="grid grid-cols-1 gap-3 border-t border-[#222228] pt-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="trade-actual-growth-r"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Actual Growth (R)
                  </label>
                  <input
                    id="trade-actual-growth-r"
                    type="text"
                    inputMode="decimal"
                    value={actualGrowthStr}
                    onChange={(e) => handleActualGrowthChange(e.target.value)}
                    placeholder={`e.g. -1, 0, or ${partialTriggerR}`}
                    className="w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-1.5 text-xs font-semibold text-white outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="trade-aimed-rr"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Aimed RR
                  </label>
                  <input
                    id="trade-aimed-rr"
                    type="number"
                    step="0.01"
                    min="0"
                    value={aimedRRStr}
                    onChange={(e) => handleAimedRRChange(e.target.value)}
                    className="w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            )}

            {status === 'Trailing SL' &&
            closedRRStr.trim() === '' &&
            actualGrowthStr.trim() === '' ? (
              <p className="text-[11px] font-medium text-sky-300">
                Enter the R-multiple where your trailing stop closed (e.g. 1.5, -0.5, or 4.2).
              </p>
            ) : (
              (!isActualGrowthValid ||
                !isClosedRRValid ||
                !isAimedRRValid) && (
                <p role="alert" className="text-[11px] font-medium text-rose-400">
                  Enter a valid number (e.g. -1, 0, or {partialTriggerR}).
                </p>
              )
            )}

            {status !== 'Running' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222228] pt-3">
                <div>
                  <label
                    htmlFor="trade-closed-at"
                    className="block text-[11px] font-medium text-slate-400"
                  >
                    Close Time (Optional)
                  </label>
                  <p className="text-[10px] text-slate-500">
                    {initialTrade?.status === 'Running'
                      ? 'Leave blank to stamp now, or pick the actual close time.'
                      : 'Leave blank to attribute daily loss to entry date.'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id="trade-closed-at"
                    type="datetime-local"
                    aria-label="Close date and time"
                    value={closedAt}
                    onChange={(e) => setClosedAt(e.target.value)}
                    className="rounded-lg border border-[#2c2c34] bg-[#101013] px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-500"
                  />
                  {closedAt && (
                    <button
                      type="button"
                      onClick={() => setClosedAt('')}
                      className="rounded-md border border-[#2c2c34] px-2 py-1 text-[11px] text-slate-400 transition hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}

          </div>

          {/* Row 4: Chart Screenshots */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardPaste className="h-4 w-4 text-cyan-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Chart Screenshots (M15 + 5x 1M)
                </h3>
              </div>
              {pasteNotice && (
                <span role="status" aria-live="polite" className="text-xs text-cyan-400">
                  {pasteNotice}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {renderChartSlot('M15 Chart', 'm15', m15Chart)}
              {m1Charts.map((chart, idx) =>
                renderChartSlot(
                  `1M #${idx + 1}`,
                  idx as 0 | 1 | 2 | 3 | 4,
                  chart,
                ),
              )}
            </div>
          </div>

          {/* Row 5: Psychology & Mistake Tags */}
          <div className="space-y-2">
            <label
              id="trade-tags-label"
              className="block text-xs font-medium text-slate-300"
            >
              Psychology &amp; Mistake Tags
            </label>
            <div
              role="group"
              aria-labelledby="trade-tags-label"
              className="flex flex-wrap items-center gap-1.5"
            >
              {Array.from(new Set([...DEFAULT_TAGS, ...tags])).map((tag) => {
                const active = tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      const removing = tags.includes(tag);
                      if (removing) {
                        setTags((prev) => prev.filter((t) => t !== tag));
                        if (tag === 'A+ Setup') {
                          setGrade((prev) => (prev === 'A+' ? undefined : prev));
                        }
                      } else if (tags.length < DB_MAX_TAGS_COUNT) {
                        setTags((prev) =>
                          prev.includes(tag) ? prev : [...prev, tag],
                        );
                        if (tag === 'A+ Setup') {
                          setGrade('A+');
                        }
                      }
                    }}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-700 bg-[#08080a] text-slate-400 hover:border-slate-600 hover:text-slate-200'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}

              <div className="inline-flex items-center gap-1">
                {(() => {
                  const handleAddCustomTag = () => {
                    const clean = clampText(
                      customTagInput.trim(),
                      DB_MAX_TAG_LEN,
                    );
                    if (
                      clean &&
                      !tags.includes(clean) &&
                      tags.length < DB_MAX_TAGS_COUNT
                    ) {
                      setTags((prev) => [...prev, clean]);
                      if (clean === 'A+ Setup') {
                        setGrade('A+');
                      }
                    }
                    setCustomTagInput('');
                  };
                  return (
                    <>
                      <input
                        type="text"
                        aria-label="Add custom tag"
                        maxLength={DB_MAX_TAG_LEN}
                        value={customTagInput}
                        onChange={(e) => setCustomTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomTag();
                          }
                        }}
                        placeholder="+ Custom tag..."
                        className="w-28 rounded-lg border border-slate-700 bg-[#08080a] px-2 py-1 text-[11px] text-white placeholder:text-slate-400 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
                      />
                      {customTagInput.trim() && (
                        <button
                          type="button"
                          disabled={tags.length >= DB_MAX_TAGS_COUNT}
                          onClick={handleAddCustomTag}
                          className="rounded-md bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-300 hover:bg-slate-700"
                        >
                          Add
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Row 6: Notes */}
          <div>
            <label
              htmlFor="trade-notes"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Psychology, Execution &amp; Management Notes
            </label>
            <textarea
              id="trade-notes"
              rows={3}
              maxLength={DB_MAX_NOTE_LEN}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document entry trigger, emotions, mistakes, or runner management..."
              className="w-full rounded-xl border border-slate-700 bg-[#08080a] p-3 text-xs text-slate-100 placeholder:text-slate-400 outline-none focus:border-cyan-500"
            />
          </div>

          {activeGuardrailBreaches.length > 0 && (
            <div className="space-y-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-rose-200">
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                <span>Risk Guardrail Breached for This Date/Scope</span>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-rose-300">
                {activeGuardrailBreaches.map((b) => (
                  <span key={b.rule} className="tabular-nums">
                    {b.label}:{' '}
                    <strong>
                      {b.unit === 'R' ? b.current.toFixed(2) : b.current}
                      {b.unit}
                    </strong>{' '}
                    / {b.unit === 'R' ? b.limit.toFixed(2) : b.limit}
                    {b.unit}
                  </span>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-rose-100">
                <input
                  type="checkbox"
                  checked={overrideGuardrail}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setOverrideGuardrail(checked);
                    if (checked) {
                      forcedRuleBreakByGuardrailRef.current = true;
                      setFollowedRules(false);
                    } else {
                      forcedRuleBreakByGuardrailRef.current = false;
                    }
                  }}
                  className="rounded border-rose-500/60 bg-slate-900 text-rose-500 focus:ring-rose-500"
                />
                <span>
                  Override guardrail lock to log this strictly as a Rule-Break trade (sets Followed Rules: No)
                </span>
              </label>
            </div>
          )}

          {submitError && (
            <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {submitError}
            </div>
          )}

          {/* Footer */}
          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={handleRequestClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                guardrailBlocked ||
                !isAimedRRValid ||
                !isActualGrowthValid ||
                !isClosedRRValid ||
                (tradeMode === 'live_account' && !accountId)
              }
              className="rounded-lg bg-cyan-500 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Save Trade'}
            </button>
          </div>
        </form>
      </div>
      {discardConfirmOpen && (
        <ConfirmDialog
          title="Discard Unsaved Changes?"
          message="You have unsaved edits on this trade. Closing now will discard them."
          confirmLabel="Discard"
          cancelLabel="Keep Editing"
          tone="danger"
          onCancel={() => setDiscardConfirmOpen(false)}
          onConfirm={() => {
            setDiscardConfirmOpen(false);
            onClose();
          }}
        />
      )}
    </div>
  );
}
