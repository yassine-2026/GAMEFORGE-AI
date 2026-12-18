import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Package,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  exportWin64Flow,
  generateGameProjectFlow,
  isTauriDesktop,
  openInUnrealFlow,
} from '../core/runtimeClient';
import type {
  AutonomousBuildTrace,
  ClarificationQuestion,
  GameProjectRecord,
} from '../core/types';

export function CreateGameScreen() {
  const [prompt, setPrompt] = useState('');
  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clarification, setClarification] =
    useState<ClarificationQuestion | null>(null);
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [result, setResult] = useState<{
    project: GameProjectRecord;
    trace: AutonomousBuildTrace;
    nativeZipPath?: string | null;
  } | null>(null);
  const [win64Msg, setWin64Msg] = useState<string | null>(null);
  const [packagingWin64, setPackagingWin64] = useState(false);

  const runGeneration = async (clarifications?: Record<string, string>) => {
    const trimmed = prompt.trim();
    if (trimmed.length < 8) {
      setErrorMsg('اكتب وصفاً أوضح للعبة التي تريد إنشاءها (8 أحرف على الأقل).');
      return;
    }

    setIsBuilding(true);
    setErrorMsg(null);
    setWin64Msg(null);
    try {
      const data = await generateGameProjectFlow({
        prompt: trimmed,
        clarifications,
      });

      if (data.needsClarification && data.clarificationQuestions?.[0]) {
        const q = data.clarificationQuestions[0];
        setClarification(q);
        setSelectedOption(q.options[0]?.value ?? '');
        return;
      }

      if (data.project && data.trace) {
        setClarification(null);
        setResult({
          project: data.project,
          trace: data.trace,
          nativeZipPath: data.nativeZipPath,
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء اللعبة.',
      );
    } finally {
      setIsBuilding(false);
    }
  };

  const handleExportWin64 = async () => {
    if (!result) return;
    setPackagingWin64(true);
    setWin64Msg(null);
    try {
      const data = await exportWin64Flow(result.project);
      setWin64Msg(data.message);
    } finally {
      setPackagingWin64(false);
    }
  };

  const handleOpenInUnreal = async () => {
    if (!result) return;
    const data = await openInUnrealFlow(result.project);
    setWin64Msg(data.message);
  };

  const resetToPrompt = () => {
    setResult(null);
    setClarification(null);
    setErrorMsg(null);
    setWin64Msg(null);
  };

  // Phase 2 Strict Clean Prompt Screen: Title + Question + ONE Textbox + ONE Button
  if (!result && !clarification && !isBuilding) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runGeneration();
          }}
          className="w-full max-w-2xl space-y-6 text-center"
        >
          <div className="space-y-2">
            <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-lg md:text-xl text-[#CBD5E1]">
              ماذا تريد أن تصنع؟
            </p>
          </div>

          <div className="text-start">
            <label htmlFor="gameforge-prompt" className="sr-only">
              وصف اللعبة
            </label>
            <textarea
              id="gameforge-prompt"
              rows={6}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="اكتب وصف اللعبة التي تريد إنشاءها بأي لغة..."
              className="w-full px-5 py-4 bg-[#0F1520] border border-[#1E293B] rounded-2xl text-base text-white placeholder-[#64748B] leading-relaxed focus:outline-none focus:border-[#3B82F6] resize-y"
            />
          </div>

          {errorMsg && (
            <p className="text-sm text-[#FCA5A5]">{errorMsg}</p>
          )}

          <button
            type="submit"
            className="mx-auto inline-flex items-center justify-center gap-2.5 px-10 py-3.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-base font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>إنشاء اللعبة</span>
          </button>
        </form>
      </main>
    );
  }

  // Single targeted clarification question when prompt has a genuine conflict/gap
  if (clarification && !isBuilding && !result) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
      >
        <div className="w-full max-w-xl border border-[#1E293B] bg-[#0F1520] rounded-2xl p-8 space-y-6">
          <div className="space-y-2 text-center">
            <h1 className="font-display text-2xl font-bold text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-base text-white leading-relaxed">
              {clarification.question.ar}
            </p>
            <p className="text-xs text-[#94A3B8]">{clarification.reason.ar}</p>
          </div>

          <div className="space-y-2.5">
            {clarification.options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setSelectedOption(opt.value)}
                className={`w-full px-4 py-3 text-sm font-medium rounded-xl border text-start transition-colors cursor-pointer ${
                  selectedOption === opt.value
                    ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                    : 'bg-[#090C12] border-[#1E293B] text-[#CBD5E1] hover:bg-[#141C2B]'
                }`}
              >
                {opt.label.ar}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              runGeneration({ [clarification.field]: selectedOption })
            }
            className="w-full py-3.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
          >
            متابعة إنشاء اللعبة
          </button>
        </div>
      </main>
    );
  }

  // Autonomous Building State
  if (isBuilding) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6"
      >
        <div className="text-center space-y-4">
          <Loader2 className="w-9 h-9 text-[#3B82F6] animate-spin mx-auto" />
          <h1 className="font-display text-2xl font-bold text-white">
            جاري إنشاء لعبتك...
          </h1>
          <p className="text-sm text-[#94A3B8]">
            تحليل الوصف، بناء مشروع Unreal Engine 5، كتابة الأنظمة، الفحص والإصلاح التلقائي.
          </p>
        </div>
      </main>
    );
  }

  // Completed Result View (clean, honest, zero code dump)
  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
    >
      {result && (
        <div className="w-full max-w-2xl space-y-6">
          <div className="text-center space-y-2">
            <h1 className="font-display text-3xl font-bold text-white">
              {result.project.name}
            </h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {result.trace.finalSummary.ar}
            </p>
          </div>

          <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[380px] overflow-y-auto">
            {result.trace.steps.map((step) => (
              <div
                key={step.id}
                className="px-4 py-3 flex items-start justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white flex items-center gap-2">
                    <span className="font-mono text-xs text-[#64748B] tabular-nums">
                      {String(step.id).padStart(2, '0')}.
                    </span>
                    <span>{step.title.ar}</span>
                  </div>
                  <p className="text-xs text-[#94A3B8] mt-0.5 text-right" dir="ltr">
                    {step.detail}
                  </p>
                </div>

                <div className="shrink-0 pt-0.5">
                  {step.status === 'completed' && (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                  )}
                  {(step.status === 'warning' || step.status === 'skipped') && (
                    <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                  )}
                  {step.status === 'failed' && (
                    <XCircle className="w-4 h-4 text-[#DC2626]" />
                  )}
                </div>
              </div>
            ))}
          </div>

          {win64Msg && (
            <div className="border border-[#D97706]/35 bg-[#D97706]/10 rounded-xl p-4 text-xs text-[#FDE68A]" dir="ltr">
              {win64Msg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            {isTauriDesktop() ? (
              <button
                type="button"
                onClick={handleOpenInUnreal}
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>فتح المشروع في Unreal Engine 5</span>
              </button>
            ) : (
              <a
                href={`/api/projects/${encodeURIComponent(result.project.slug)}/export-zip`}
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل مشروع UE5 (.zip)</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleExportWin64}
              disabled={packagingWin64}
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#1E293B] hover:bg-[#273549] text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              {packagingWin64 ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Package className="w-4 h-4" />
              )}
              <span>تصدير نسخة Windows</span>
            </button>

            <button
              type="button"
              onClick={resetToPrompt}
              className="inline-flex items-center gap-2 px-5 py-3 border border-[#1E293B] hover:bg-[#141C2B] text-[#CBD5E1] text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إنشاء لعبة جديدة</span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
