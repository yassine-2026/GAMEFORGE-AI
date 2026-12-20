import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import {
  getSystemCompatibilitySummary,
  isTauriDesktop,
  runInstallerFlow,
  type SystemCompatibilitySummary,
} from '../core/runtimeClient';
import type {
  InstallerProgressEvent,
  InstallStateRecord,
  Language,
  ReadinessStatus,
} from '../core/types';

interface InstallerScreenProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  initialState: InstallStateRecord | null;
  onAutoEnterStudio: (state: InstallStateRecord) => void;
}

const COPY: Record<
  Language,
  {
    dir: 'rtl' | 'ltr';
    subtitle: string;
    economyLabel: string;
    installBtn: string;
    scanningTitle: string;
    readyTitle: string;
    verifiedCount: (done: number) => string;
    cancelBtn: string;
    cancelledMsg: string;
    retryBtn: string;
    rescanBtn: string;
    winBundleBtn: string;
    continueBtn: string;
    economyTip: string;
    readinessHeading: string;
    unsignedNotice: string;
    signingLabel: string;
  }
> = {
  ar: {
    dir: 'rtl',
    subtitle: 'استوديو الذكاء الاصطناعي لإنشاء ألعاب Unreal Engine 5 محلياً.',
    economyLabel: 'الوضع الاقتصادي (نماذج 3B للأجهزة 8–12GB RAM)',
    installBtn: 'تنزيل',
    scanningTitle: 'جاري فحص الجهاز وتجهيز مكونات الاستوديو...',
    readyTitle: 'تم التحقق من جميع المكونات. جاري الدخول إلى الاستوديو...',
    verifiedCount: (done) => `تم التحقق من ${done} من أصل 20 مرحلة.`,
    cancelBtn: 'إيقاف الفحص',
    cancelledMsg: 'تم إيقاف الفحص بأمان بناءً على طلبك.',
    retryBtn: 'إعادة المحاولة',
    rescanBtn: 'إعادة الفحص',
    winBundleBtn: 'تنزيل حزمة Windows الكاملة',
    continueBtn: 'متابعة لإنشاء مشروع UE5',
    economyTip: 'يُنصح بتفعيل الوضع الاقتصادي (نماذج 3B) لأن ذاكرة RAM/VRAM محدودة على هذا الجهاز.',
    readinessHeading: 'تقرير الجاهزية التفصيلي',
    unsignedNotice: 'ملاحظة التوقيع الرقمي (UNSIGNED): النسخة الحالية غير موقّعة بشهادة Windows Authenticode؛ قد يعرض Windows SmartScreen تحذيراً عند التشغيل لأول مرة.',
    signingLabel: 'التوقيع',
  },
  en: {
    dir: 'ltr',
    subtitle: 'Autonomous local AI studio for Unreal Engine 5 game development.',
    economyLabel: 'Economy Mode (3B models for 8–12GB RAM)',
    installBtn: 'Verify & Setup',
    scanningTitle: 'Inspecting workstation hardware and local tools...',
    readyTitle: 'All mandatory components verified. Entering studio...',
    verifiedCount: (done) => `Verified ${done} of 20 host checks.`,
    cancelBtn: 'Cancel Check',
    cancelledMsg: 'Workstation verification cancelled safely.',
    retryBtn: 'Retry',
    rescanBtn: 'Re-run Checks',
    winBundleBtn: 'Download Windows Studio Bundle (.zip)',
    continueBtn: 'Continue to UE5 Studio',
    economyTip: 'Economy Mode (3B models) recommended for limited RAM/VRAM on this machine.',
    readinessHeading: 'Deep Readiness Report',
    unsignedNotice: 'Code-signing disclosure (UNSIGNED): Binary is currently unsigned without an Authenticode certificate; Windows SmartScreen may prompt on first run.',
    signingLabel: 'SIGNING',
  },
  fr: {
    dir: 'ltr',
    subtitle: 'Studio IA local autonome pour la création de jeux Unreal Engine 5.',
    economyLabel: 'Mode Économique (modèles 3B pour 8–12Go RAM)',
    installBtn: 'Vérifier et installer',
    scanningTitle: 'Vérification du matériel et des outils locaux...',
    readyTitle: 'Tous les composants obligatoires sont vérifiés. Ouverture du studio...',
    verifiedCount: (done) => `${done} sur 20 vérifications complétées.`,
    cancelBtn: 'Annuler',
    cancelledMsg: 'Vérification annulée proprement.',
    retryBtn: 'Réessayer',
    rescanBtn: 'Relancer l’analyse',
    winBundleBtn: 'Télécharger le bundle Windows (.zip)',
    continueBtn: 'Continuer vers le studio UE5',
    economyTip: 'Le mode économique (3B) est recommandé vu la RAM/VRAM disponible.',
    readinessHeading: 'Rapport de compatibilité détaillé',
    unsignedNotice: 'Signature numérique (UNSIGNED) : cet exécutable n’est pas signé avec un certificat Authenticode Windows ; SmartScreen peut afficher un avertissement.',
    signingLabel: 'SIGNATURE',
  },
};

function readinessBadgeStyle(status: ReadinessStatus): string {
  if (status === 'PASS') return 'text-[#4ADE80] border-[#16A34A]/40 bg-[#16A34A]/10';
  if (status === 'FAIL') return 'text-[#FCA5A5] border-[#DC2626]/40 bg-[#DC2626]/10';
  if (status === 'BLOCKED') return 'text-[#FDE68A] border-[#D97706]/40 bg-[#D97706]/10';
  if (status === 'NOT_INSTALLED') return 'text-[#FDBA74] border-[#EA580C]/40 bg-[#EA580C]/10';
  return 'text-[#94A3B8] border-[#334155] bg-[#1E293B]/60';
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const t = COPY[lang];

  useEffect(() => {
    if (initialState && !state) {
      setState(initialState);
    }
  }, [initialState, state]);

  useEffect(() => {
    if (state) {
      getSystemCompatibilitySummary().then(setCompat).catch(() => undefined);
    }
  }, [state]);

  const handleInstall = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setErrorMsg(null);
    setProgress(null);

    try {
      const next = await runInstallerFlow(economyMode, {
        onProgress: setProgress,
        signal: controller.signal,
      });
      setState(next);

      if (next.allCriticalReady) {
        setTimeout(() => {
          onAutoEnterStudio(next);
        }, 600);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg(t.cancelledMsg);
      } else {
        setErrorMsg(err instanceof Error ? err.message : t.cancelledMsg);
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const languageBar = (
    <div
      className="fixed top-5 end-5 z-20 flex items-center gap-1 border border-[#1E293B] bg-[#0F1520] rounded-lg p-1"
      role="group"
      aria-label="Language"
    >
      {(['ar', 'en', 'fr'] as Language[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => onChangeLang(code)}
          className={`px-2.5 py-1 text-xs font-mono uppercase rounded transition-colors cursor-pointer ${
            lang === code
              ? 'bg-[#2563EB] text-white'
              : 'text-[#94A3B8] hover:text-white'
          }`}
        >
          {code}
        </button>
      ))}
    </div>
  );

  // First-Launch View: Title + Subtitle + Economy Toggle + Single Install Button
  if (!state && !running && !errorMsg) {
    return (
      <main
        dir={t.dir}
        className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6"
      >
        {languageBar}
        <div className="text-center max-w-lg w-full space-y-8">
          <div className="space-y-3">
            <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-base md:text-lg text-[#94A3B8]">{t.subtitle}</p>
          </div>

          <label className="inline-flex items-center justify-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={economyMode}
              onChange={(e) => setEconomyMode(e.target.checked)}
              className="rounded border-[#334155] bg-[#0F1520] text-[#2563EB]"
            />
            <span>{t.economyLabel}</span>
          </label>

          <div>
            <button
              type="button"
              onClick={handleInstall}
              className="mx-auto inline-flex items-center justify-center gap-3 px-12 py-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-lg font-semibold rounded-xl transition-colors cursor-pointer"
            >
              <Download className="w-5 h-5" />
              <span>{t.installBtn}</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const completedCount =
    state?.stages.filter((s) => s.status === 'completed').length ?? 0;
  const readiness = state?.readinessReport;
  const signingStatus = state?.signingStatus ?? readiness?.signingStatus ?? 'UNSIGNED';

  return (
    <main
      dir={t.dir}
      className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
    >
      {languageBar}
      <div className="max-w-3xl w-full space-y-6">
        <div className="text-center space-y-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            GAMEFORGE AI
          </h1>
          <p className="text-sm text-[#94A3B8]">
            {running
              ? t.scanningTitle
              : state?.allCriticalReady
                ? t.readyTitle
                : t.verifiedCount(completedCount)}
          </p>
        </div>

        {running && (
          <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl p-8 space-y-5">
            <div className="flex flex-col items-center gap-3 text-center">
              <Loader2 className="w-8 h-8 text-[#3B82F6] animate-spin" />
              <p className="text-sm font-medium text-white">
                {progress?.operation || t.scanningTitle}
              </p>
              {progress && (
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-mono text-[#94A3B8]" dir="ltr">
                  <span>Phase {progress.phaseId}/20 ({progress.phaseKey})</span>
                  {progress.totalBytes ? (
                    <span>
                      {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}
                    </span>
                  ) : null}
                  {progress.speedBytesPerSec ? (
                    <span>{formatBytes(progress.speedBytesPerSec)}/s</span>
                  ) : null}
                  {typeof progress.etaSeconds === 'number' ? (
                    <span>ETA {progress.etaSeconds}s</span>
                  ) : null}
                </div>
              )}
            </div>

            <div className="space-y-1.5" dir="ltr">
              <div className="flex justify-between text-xs font-mono text-[#94A3B8] tabular-nums">
                <span>{progress?.phaseKey ?? 'initializing'}</span>
                <span>{progress?.percent ?? 5}%</span>
              </div>
              <div className="h-2 bg-[#1E293B] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-200"
                  style={{ width: `${progress?.percent ?? 5}%` }}
                />
              </div>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-2 px-5 py-2 border border-[#DC2626]/40 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#FCA5A5] text-xs font-medium rounded-lg cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t.cancelBtn}</span>
              </button>
            </div>
          </div>
        )}

        {errorMsg && !running && (
          <div className="border border-[#DC2626]/40 bg-[#DC2626]/10 rounded-xl p-6 text-center space-y-4">
            <p className="text-sm text-[#FCA5A5]">{errorMsg}</p>
            <button
              type="button"
              onClick={handleInstall}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.retryBtn}</span>
            </button>
          </div>
        )}

        {state && !running && (
          <div className="space-y-4">
            {compat && (
              <div
                className="border border-[#1E293B] bg-[#0F1520] rounded-xl p-4 space-y-3"
                data-testid="compat-summary"
              >
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs" dir="ltr">
                  <div>
                    <div className="text-[#64748B] font-mono">RAM / VRAM</div>
                    <div className="text-white font-mono tabular-nums">
                      {compat.totalRamGb} GB / {compat.vramGb} GB
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B] font-mono">PROFILE</div>
                    <div className="text-white font-mono">{compat.profileLabel}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B] font-mono">UE5 / BLENDER</div>
                    <div className="text-white font-mono">
                      {compat.ue5Found ? `UE ${compat.ue5Version ?? '5.x'}` : 'MISSING'} ·{' '}
                      {compat.blenderFound ? 'OK' : 'MISSING'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B] font-mono">
                      OLLAMA / {compat.isWindows ? 'MSVC' : 'C++'}
                    </div>
                    <div className="text-white font-mono">
                      {compat.ollamaRunning ? 'ONLINE' : 'OFFLINE'} ·{' '}
                      {compat.cppCompilerFound ? 'OK' : 'MISSING'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B] font-mono">{t.signingLabel}</div>
                    <div
                      className={`font-mono font-semibold ${
                        signingStatus === 'SIGNED' ? 'text-[#4ADE80]' : 'text-[#FDE68A]'
                      }`}
                    >
                      {signingStatus}
                    </div>
                  </div>
                </div>
                {compat.economyRecommended && (
                  <p className="text-xs text-[#FDE68A] border-t border-[#1E293B] pt-2.5">
                    {t.economyTip}
                  </p>
                )}
              </div>
            )}

            {signingStatus === 'UNSIGNED' && (
              <div className="border border-[#D97706]/35 bg-[#D97706]/10 rounded-xl p-3.5 flex items-start gap-3 text-xs text-[#FDE68A]">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                <span>{t.unsignedNotice}</span>
              </div>
            )}

            {state.licenseNotice && (
              <div className="border border-[#D97706]/35 bg-[#D97706]/10 rounded-xl p-3.5 flex items-start gap-3 text-xs text-[#FDE68A]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                <span>{state.licenseNotice[lang] ?? state.licenseNotice.en}</span>
              </div>
            )}

            {readiness && (
              <div
                className="border border-[#1E293B] bg-[#0F1520] rounded-xl p-4 space-y-3"
                data-testid="readiness-report"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    {t.readinessHeading}
                  </h2>
                  <div className="flex items-center gap-2 text-[11px] font-mono" dir="ltr">
                    <span className="text-[#4ADE80]">PASS:{readiness.summary.pass}</span>
                    <span className="text-[#FCA5A5]">FAIL:{readiness.summary.fail}</span>
                    <span className="text-[#FDE68A]">BLOCKED:{readiness.summary.blocked}</span>
                    <span className="text-[#FDBA74]">MISSING:{readiness.summary.notInstalled}</span>
                    <span
                      className={`px-2 py-0.5 rounded border ${readinessBadgeStyle(readiness.overallStatus)}`}
                    >
                      {readiness.overallStatus}
                    </span>
                  </div>
                </div>

                <div
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[210px] overflow-y-auto"
                  dir="ltr"
                >
                  {readiness.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="rounded-lg border border-[#1E293B] bg-[#090C12] px-3 py-2 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">
                          {chk.label}
                          {chk.mandatory ? ' *' : ''}
                        </div>
                        <p className="text-[11px] text-[#94A3B8] truncate">{chk.detail}</p>
                        {chk.remediation && chk.status !== 'PASS' && (
                          <p className="text-[10px] text-[#FCA5A5] truncate">{chk.remediation}</p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 text-[10px] font-mono rounded border ${readinessBadgeStyle(chk.status)}`}
                      >
                        {chk.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[300px] overflow-y-auto">
              {state.stages.map((stage) => (
                <div
                  key={stage.id}
                  className="px-4 py-3 flex items-start justify-between gap-4"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-medium text-white flex items-center gap-2">
                      <span className="font-mono text-xs text-[#64748B] tabular-nums">
                        {String(stage.id).padStart(2, '0')}.
                      </span>
                      <span>{stage.title[lang] ?? stage.title.en}</span>
                      {stage.sizeRequiredGb ? (
                        <span className="text-xs font-mono text-[#64748B] tabular-nums" dir="ltr">
                          ~{stage.sizeRequiredGb} GB
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[#94A3B8] text-start" dir="ltr">
                      {stage.detail}
                    </p>
                    {stage.errorReason && (
                      <p className="text-xs text-[#FCA5A5] text-start" dir="ltr">
                        {stage.errorReason}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 pt-0.5">
                    {stage.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                    )}
                    {stage.status === 'warning' && (
                      <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                    )}
                    {stage.status === 'failed' && (
                      <XCircle className="w-4 h-4 text-[#DC2626]" />
                    )}
                  </div>
                </div>
              ))}
            </div>

            {!state.allCriticalReady && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleInstall}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t.rescanBtn}</span>
                </button>

                {!isTauriDesktop() && (
                  <a
                    href="/api/studio/windows-bundle"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1E293B] hover:bg-[#273549] text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.winBundleBtn}</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => onAutoEnterStudio(state)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 border border-[#1E293B] hover:bg-[#141C2B] text-[#CBD5E1] text-sm font-medium rounded-lg transition-colors cursor-pointer"
                >
                  <span>{t.continueBtn}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
