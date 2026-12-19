import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  getSystemCompatibilitySummary,
  isTauriDesktop,
  runInstallerFlow,
  type SystemCompatibilitySummary,
} from '../core/runtimeClient';
import type { InstallStateRecord } from '../core/types';

interface InstallerScreenProps {
  initialState: InstallStateRecord | null;
  onAutoEnterStudio: (state: InstallStateRecord) => void;
}

export function InstallerScreen({
  initialState,
  onAutoEnterStudio,
}: InstallerScreenProps) {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<InstallStateRecord | null>(initialState);
  const [compat, setCompat] = useState<SystemCompatibilitySummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (state) {
      getSystemCompatibilitySummary().then(setCompat).catch(() => undefined);
    }
  }, [state]);

  const handleInstall = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const next = await runInstallerFlow(false);
      setState(next);

      if (next.allCriticalReady) {
        setTimeout(() => {
          onAutoEnterStudio(next);
        }, 600);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'تعذر إكمال الفحص والتثبيت. حاول مرة أخرى.',
      );
    } finally {
      setRunning(false);
    }
  };

  // Phase 1 Strict First-Launch View: Title + Subtitle + ONE single button ("تنزيل")
  if (!state && !running && !errorMsg) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6"
      >
        <div className="text-center max-w-lg w-full space-y-8">
          <div className="space-y-3">
            <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-base md:text-lg text-[#94A3B8]">
              استوديو الذكاء الاصطناعي لإنشاء الألعاب.
            </p>
          </div>

          <button
            type="button"
            onClick={handleInstall}
            className="mx-auto inline-flex items-center justify-center gap-3 px-12 py-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-lg font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <Download className="w-5 h-5" />
            <span>تنزيل</span>
          </button>
        </div>
      </main>
    );
  }

  const completedCount =
    state?.stages.filter((s) => s.status === 'completed').length ?? 0;

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
    >
      <div className="max-w-2xl w-full space-y-6">
        <div className="text-center space-y-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            GAMEFORGE AI
          </h1>
          <p className="text-sm text-[#94A3B8]">
            {running
              ? 'جاري فحص الجهاز وتجهيز جميع مكونات الاستوديو...'
              : state?.allCriticalReady
                ? 'تم التحقق من جميع المكونات. جاري الدخول إلى الاستوديو...'
                : `تم التحقق من ${completedCount} من أصل 20 مرحلة.`}
          </p>
        </div>

        {running && (
          <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl p-10 flex flex-col items-center justify-center gap-4">
            <Loader2 className="w-8 h-8 text-[#3B82F6] animate-spin" />
            <p className="text-sm text-[#CBD5E1]">
              فحص Windows والعتاد وOllama والنماذج وUnreal Engine 5 وBlender...
            </p>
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
              <span>إعادة المحاولة</span>
            </button>
          </div>
        )}

        {state && !running && (
          <div className="space-y-4">
            {compat && (
              <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl p-4 space-y-3" data-testid="compat-summary">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs" dir="ltr">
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
                      OLLAMA / {compat.isWindows ? 'MSVC' : 'C++ (G++)'}
                    </div>
                    <div className="text-white font-mono">
                      {compat.ollamaRunning ? 'ONLINE' : 'OFFLINE'} ·{' '}
                      {compat.cppCompilerFound ? 'OK' : 'MISSING'}
                    </div>
                  </div>
                </div>
                {compat.economyRecommended && (
                  <p className="text-xs text-[#FDE68A] border-t border-[#1E293B] pt-2.5">
                    يُنصح بتفعيل الوضع الاقتصادي (نماذج 3B) لأن ذاكرة RAM/VRAM محدودة على هذا الجهاز.
                  </p>
                )}
              </div>
            )}

            {state.licenseNotice && (
              <div className="border border-[#D97706]/35 bg-[#D97706]/10 rounded-xl p-4 flex items-start gap-3 text-sm text-[#FDE68A]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                <span>{state.licenseNotice.ar}</span>
              </div>
            )}

            <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[380px] overflow-y-auto">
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
                      <span>{stage.title.ar}</span>
                      {stage.sizeRequiredGb ? (
                        <span className="text-xs font-mono text-[#64748B] tabular-nums" dir="ltr">
                          ~{stage.sizeRequiredGb} GB
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[#94A3B8] text-right" dir="ltr">
                      {stage.detail}
                    </p>
                    {stage.errorReason && (
                      <p className="text-xs text-[#FCA5A5] text-right" dir="ltr">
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
                  <span>إعادة الفحص</span>
                </button>

                {!isTauriDesktop() && (
                  <a
                    href="/api/studio/windows-bundle"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1E293B] hover:bg-[#273549] text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>تنزيل حزمة Windows الكاملة</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => onAutoEnterStudio(state)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 border border-[#1E293B] hover:bg-[#141C2B] text-[#CBD5E1] text-sm font-medium rounded-lg transition-colors cursor-pointer"
                >
                  <span>متابعة لإنشاء مشروع UE5</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
