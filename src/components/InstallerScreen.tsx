import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import {
  getSystemCompatibilitySummary,
  isTauriDesktop,
  launchEpicLauncherFlow,
  runInstallerFlow,
  type SystemCompatibilitySummary,
} from '../core/runtimeClient';
import type {
  InstallerProgressEvent,
  InstallStateRecord,
  Language,
  ReadinessStatus,
} from '../core/types';
import { INSTALLER_UI_COPY } from '../core/uiCopy';

interface InstallerScreenProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  initialState: InstallStateRecord | null;
  onAutoEnterStudio: (state: InstallStateRecord) => void;
}

function readinessTextClass(status: ReadinessStatus): string {
  if (status === 'PASS') return 'text-[#4ADE80] border-[#16A34A]/35 bg-[#16A34A]/10';
  if (status === 'FAIL') return 'text-[#FCA5A5] border-[#DC2626]/35 bg-[#DC2626]/10';
  if (status === 'BLOCKED') return 'text-[#FDE68A] border-[#D97706]/35 bg-[#D97706]/10';
  if (status === 'NOT_INSTALLED') return 'text-[#FDBA74] border-[#EA580C]/35 bg-[#EA580C]/10';
  return 'text-[#94A3B8] border-white/10 bg-white/[0.03]';
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function InstallerScreen({
  lang,
  onChangeLang,
  initialState,
  onAutoEnterStudio,
}: InstallerScreenProps) {
  const [running, setRunning] = useState(false);
  const [economyMode, setEconomyMode] = useState(false);
  const [state, setState] = useState<InstallStateRecord | null>(initialState);
  const [compat, setCompat] = useState<SystemCompatibilitySummary | null>(null);
  const [progress, setProgress] = useState<InstallerProgressEvent | null>(null);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [epicNote, setEpicNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const t = INSTALLER_UI_COPY[lang];

  useEffect(() => {
    if (initialState && !state) {
      setState(initialState);
    }
  }, [initialState, state]);

  useEffect(() => {
    getSystemCompatibilitySummary().then(setCompat).catch(() => undefined);
  }, [state]);

  const handleInstall = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setErrorMsg(null);
    setEpicNote(null);
    setLiveLogs([]);
    setProgress({
      runId: 'init',
      phaseId: 0,
      phaseKey: 'starting',
      operation: t.scanningTitle,
      percent: 4,
      downloadedBytes: 0,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds: null,
      status: 'running',
      timestamp: new Date().toISOString(),
    });

    try {
      const result = await runInstallerFlow(economyMode, {
        signal: controller.signal,
        onProgress: (ev) => {
          setProgress(ev);
          if (ev.operation) {
            setLiveLogs((prev) => {
              const line = `[${ev.phaseId}/20] ${ev.operation}`;
              return prev[prev.length - 1] === line ? prev : [...prev.slice(-49), line];
            });
          }
        },
      });
      setState(result);
      if (result.allCriticalReady) {
        onAutoEnterStudio(result);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg(t.cancelledMsg);
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleEpicLaunch = async () => {
    const res = await launchEpicLauncherFlow();
    if (!res.launched) {
      setEpicNote(
        lang === 'ar'
          ? 'افتح Epic Games Launcher على Windows أو استخدم رابط unrealengine.com أدناه.'
          : lang === 'fr'
            ? 'Ouvrez Epic Games Launcher sur Windows ou visitez unrealengine.com ci-dessous.'
            : 'Open Epic Games Launcher on Windows or use the Unreal Engine website link below.',
      );
    }
  };

  const readinessChecks = state?.readinessReport?.checks ?? [];
  const completedCount =
    state?.stages.filter((s) => s.status === 'completed').length ?? progress?.phaseId ?? 0;

  return (
    <div
      dir={t.dir}
      className="min-h-screen bg-[#070A10] text-[#E6EDF7] flex flex-col justify-between px-4 py-6 sm:px-6"
    >
      {/* Minimal Header */}
      <header className="w-full max-w-3xl mx-auto flex items-center justify-between border-b border-white/[0.06] pb-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-block w-2 h-2 rounded-full bg-[#3B82F6]" aria-hidden="true" />
          <span className="font-semibold tracking-tight text-base text-white">GAMEFORGE AI</span>
        </div>

        <div className="flex items-center gap-1 text-xs">
          {(['ar', 'en', 'fr'] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => onChangeLang(code)}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                lang === code
                  ? 'bg-[#3B82F6] text-white font-medium'
                  : 'text-[#8B98B0] hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              {code.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      {/* Main Centered Setup Surface */}
      <main className="w-full max-w-3xl mx-auto my-auto py-8 gf-fade-up">
        <section className="rounded-xl border border-white/[0.08] bg-[#0D121B] p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="space-y-2 text-center">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-sm text-[#94A3B8] max-w-xl mx-auto">{t.subtitle}</p>
          </div>

          {/* Concise Hardware One-Liner (no KPI boxes) */}
          {compat && (
            <div className="text-center text-xs text-[#94A3B8] border-y border-white/[0.05] py-2.5 tabular-nums">
              {compat.cpuLabel} · {compat.totalRamGb} GB RAM · {compat.vramGb} GB VRAM ·{' '}
              <span className={compat.ue5Found ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                {compat.ue5Found ? `UE ${compat.ue5Version}` : 'UE5 missing'}
              </span>{' '}
              ·{' '}
              <span className={compat.blenderFound ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                {compat.blenderFound ? 'Blender OK' : 'Blender missing'}
              </span>{' '}
              ·{' '}
              <span className={compat.ollamaRunning ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                {compat.ollamaRunning ? 'Ollama OK' : 'Ollama offline'}
              </span>
            </div>
          )}

          {/* Primary Single CTA or Active Animated Progress */}
          {!running && !state && (
            <div className="flex flex-col items-center gap-4 pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={economyMode}
                  onChange={(e) => setEconomyMode(e.target.checked)}
                  className="rounded border-white/20 bg-[#070A10] text-[#3B82F6] focus:ring-[#3B82F6]"
                />
                <span>{t.economyLabel}</span>
              </label>

              {compat?.economyRecommended && !economyMode && (
                <p className="text-xs text-[#FBBF24] text-center">{t.economyTip}</p>
              )}

              <button
                type="button"
                onClick={handleInstall}
                className="inline-flex items-center justify-center gap-2.5 px-8 py-3.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.99] text-white font-medium text-sm shadow-lg shadow-blue-950/50 transition-all cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.installBtn}</span>
              </button>

              {errorMsg && (
                <p className="text-xs text-[#FCA5A5] text-center max-w-md">{errorMsg}</p>
              )}
            </div>
          )}

          {/* Live Setup Progress */}
          {running && (
            <div className="space-y-4 rounded-lg border border-white/[0.06] bg-[#070A10] p-5 gf-fade-up">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Loader2 className="w-4 h-4 text-[#3B82F6] animate-spin shrink-0" />
                  <span className="text-sm font-medium text-white truncate">
                    {progress?.operation || t.scanningTitle}
                  </span>
                </div>
                <span className="text-sm font-mono font-semibold text-[#60A5FA] tabular-nums shrink-0">
                  {progress?.percent ?? 0}%
                </span>
              </div>

              <div className="w-full h-2 bg-white/[0.06] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3B82F6] gf-shimmer-bar transition-all duration-300"
                  style={{ width: `${Math.max(4, progress?.percent ?? 0)}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8B98B0] tabular-nums">
                <span>{t.verifiedCount(progress?.phaseId ?? 0)}</span>
                {progress && (progress.downloadedBytes > 0 || progress.etaSeconds !== null) && (
                  <span className="font-mono">
                    {progress.downloadedBytes > 0
                      ? `${formatBytes(progress.downloadedBytes)}${progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ''}`
                      : ''}
                    {progress.speedBytesPerSec ? ` · ${formatBytes(progress.speedBytesPerSec)}/s` : ''}
                    {progress.etaSeconds !== null ? ` · ETA ${progress.etaSeconds}s` : ''}
                  </span>
                )}
              </div>

              <p className="text-[11px] text-[#64748B]">{t.trayHint}</p>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setDetailsOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white transition-colors"
                >
                  {detailsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>{detailsOpen ? t.detailsToggleHide : t.detailsToggleShow}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-xs text-[#FCA5A5] transition-colors"
                >
                  <Square className="w-3 h-3" />
                  <span>{t.cancelBtn}</span>
                </button>
              </div>

              {detailsOpen && liveLogs.length > 0 && (
                <div className="mt-2 max-h-40 overflow-y-auto rounded-md border border-white/[0.06] bg-[#0B0F17] p-3 font-mono text-[11px] text-[#94A3B8] space-y-1">
                  {liveLogs.map((line, i) => (
                    <div key={`${i}-${line.slice(0, 12)}`}>{line}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Completed Verification / Honest Missing-Tool Notice */}
          {!running && state && (
            <div className="space-y-4 gf-fade-up">
              <div className="rounded-lg border border-white/[0.07] bg-[#070A10] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {state.allCriticalReady ? (
                    <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <p dir="auto" className="text-sm font-medium text-white text-start">
                      {state.allCriticalReady ? t.readyTitle : state.summary}
                    </p>
                    <p className="text-xs text-[#8B98B0] tabular-nums">
                      {t.verifiedCount(completedCount)} · {t.signingLabel}: {state.signingStatus ?? 'UNSIGNED'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Epic Games Launcher License Card when UE5 is missing */}
              {state.requiresLicenseApproval && (
                <div className="rounded-lg border border-[#D97706]/30 bg-[#D97706]/[0.06] p-4 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-[#FDE68A]">{t.epicTitle}</p>
                      <p className="text-xs text-[#D1D5DB]">{t.epicDesc}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 ps-6">
                    <button
                      type="button"
                      onClick={handleEpicLaunch}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D97706]/40 bg-[#D97706]/15 hover:bg-[#D97706]/25 text-xs text-[#FDE68A] transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t.epicBtn}</span>
                    </button>
                    <a
                      href="https://www.unrealengine.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-white underline underline-offset-4"
                    >
                      <span>{t.epicSite}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {epicNote && <p className="text-[11px] text-[#94A3B8] ps-6">{epicNote}</p>}
                </div>
              )}

              {/* Unsigned SmartScreen Disclosure */}
              {state.signingStatus !== 'SIGNED' && (
                <p className="text-[11px] text-[#94A3B8] px-1">{t.unsignedNotice}</p>
              )}

              {/* Collapsible 20-Stage & Readiness Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => setDetailsOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white transition-colors"
                >
                  {detailsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>
                    {detailsOpen ? t.detailsToggleHide : t.readinessHeading}
                  </span>
                </button>

                {detailsOpen && (
                  <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                    {readinessChecks.map((check) => (
                      <div
                        key={check.id}
                        className="flex items-start justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#070A10] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-white">{check.label}</div>
                          <div className="text-[11px] text-[#94A3B8] break-words">{check.detail}</div>
                          {check.remediation && (
                            <div className="text-[11px] text-[#93C5FD] mt-0.5 break-words">{check.remediation}</div>
                          )}
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-mono ${readinessTextClass(
                            check.status,
                          )}`}
                        >
                          {check.status}
                        </span>
                      </div>
                    ))}

                    {state.stages.map((st) => (
                      <div
                        key={st.id}
                        className="flex items-start justify-between gap-3 rounded-lg border border-white/[0.05] bg-[#0A0E16] px-3 py-2 text-xs"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {st.status === 'completed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" />
                          ) : st.status === 'failed' ? (
                            <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <span className="font-medium text-white">
                              {st.id}. {lang === 'ar' ? st.title.ar : st.title.en}
                            </span>
                            {st.detail && (
                              <div className="text-[11px] text-[#8B98B0] break-words">{st.detail}</div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {errorMsg && <p className="text-xs text-[#FCA5A5]">{errorMsg}</p>}

              {/* Clean Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleInstall}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs font-medium text-white transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{errorMsg ? t.retryBtn : t.rescanBtn}</span>
                  </button>

                  {!isTauriDesktop() && (
                    <a
                      href="/api/studio/windows-bundle"
                      download
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs font-medium text-[#E2E8F0] transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.winBundleBtn}</span>
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onAutoEnterStudio(state)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  <span>{t.continueBtn}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Subtle Poly Haven CC0 Footer Credit */}
      <footer className="w-full max-w-3xl mx-auto flex items-center justify-center border-t border-white/[0.05] pt-4 text-xs text-[#64748B]">
        <a
          href="https://polyhaven.com"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 hover:text-[#CBD5E1] transition-colors"
        >
          <span>{t.polyHavenCredit}</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </footer>
    </div>
  );
}
