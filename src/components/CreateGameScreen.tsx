import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Loader2,
  Package,
  Play,
  RotateCcw,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  create10ExecutionPhases,
  exportWin64Flow,
  generateGameProjectFlow,
  isTauriDesktop,
  openInUnrealFlow,
  type GenerationProgressUpdate,
} from '../core/runtimeClient';
import type {
  AcceptanceTestStatus,
  AutonomousBuildTrace,
  ClarificationQuestion,
  GameProjectRecord,
  Language,
} from '../core/types';

type QualityProfile = 'economy' | 'standard' | 'workstation';
type ResultTab = 'phases' | 'report' | 'logs' | 'assets';

const UI_COPY: Record<
  Language,
  {
    dir: 'rtl' | 'ltr';
    subtitle: string;
    promptLabel: string;
    promptPlaceholder: string;
    profileLabel: string;
    profiles: Record<QualityProfile, string>;
    createBtn: string;
    continueBtn: string;
    shortPromptError: string;
    buildingTitle: string;
    stopBtn: string;
    stoppedNote: string;
    tabPhases: string;
    tabReport: string;
    tabLogs: string;
    tabAssets: string;
    noLogs: string;
    noAssets: string;
    noReport: string;
    openUe5: string;
    downloadZip: string;
    exportWin64: string;
    newGame: string;
    completedCount: (done: number, total: number) => string;
  }
> = {
  ar: {
    dir: 'rtl',
    subtitle: 'ماذا تريد أن تصنع؟',
    promptLabel: 'وصف اللعبة',
    promptPlaceholder: 'اكتب وصف اللعبة التي تريد إنشاءها بأي لغة...',
    profileLabel: 'ملف الأداء',
    profiles: {
      economy: 'اقتصادي (أجهزة 8–12GB RAM)',
      standard: 'متوازن (قياسي)',
      workstation: 'متقدم (محطة عمل)',
    },
    createBtn: 'إنشاء اللعبة',
    continueBtn: 'متابعة إنشاء اللعبة',
    shortPromptError: 'اكتب وصفاً أوضح للعبة التي تريد إنشاءها (8 أحرف على الأقل).',
    buildingTitle: 'جاري إنشاء مشروع اللعبة...',
    stopBtn: 'إيقاف',
    stoppedNote: 'تم إيقاف عملية الإنشاء بأمان.',
    tabPhases: 'المراحل (10)',
    tabReport: 'تقرير الاختبارات',
    tabLogs: 'السجل',
    tabAssets: 'الأصول',
    noLogs: 'لا توجد سجلات تنفيذ مسجلة.',
    noAssets: 'لم يتم تصدير ملفات FBX بعد (تتطلب Blender على الجهاز المحلي).',
    noReport: 'تقرير القبول غير متاح لهذه العملية.',
    openUe5: 'فتح المشروع في Unreal Engine 5',
    downloadZip: 'تنزيل مشروع UE5 (.zip)',
    exportWin64: 'تصدير نسخة Windows',
    newGame: 'إنشاء لعبة جديدة',
    completedCount: (done, total) => `${done} / ${total} مراحل`,
  },
  en: {
    dir: 'ltr',
    subtitle: 'What do you want to build?',
    promptLabel: 'Game description',
    promptPlaceholder: 'Describe your game in Arabic, English, or French...',
    profileLabel: 'Profile',
    profiles: {
      economy: 'Economy (8–12GB RAM)',
      standard: 'Standard',
      workstation: 'Workstation',
    },
    createBtn: 'Create Game',
    continueBtn: 'Continue',
    shortPromptError: 'Please write a clearer game description (at least 8 characters).',
    buildingTitle: 'Building your UE5 project...',
    stopBtn: 'Stop',
    stoppedNote: 'Generation stopped safely.',
    tabPhases: 'Phases (10)',
    tabReport: 'Test Report',
    tabLogs: 'Logs',
    tabAssets: 'Assets',
    noLogs: 'No execution logs recorded.',
    noAssets: 'No exported FBX files yet (requires local Blender).',
    noReport: 'Acceptance report unavailable for this run.',
    openUe5: 'Open in Unreal Engine 5',
    downloadZip: 'Download UE5 Project (.zip)',
    exportWin64: 'Export Windows Build',
    newGame: 'Create New Game',
    completedCount: (done, total) => `${done} / ${total} phases`,
  },
  fr: {
    dir: 'ltr',
    subtitle: 'Que voulez-vous créer ?',
    promptLabel: 'Description du jeu',
    promptPlaceholder: 'Décrivez votre jeu en arabe, anglais ou français...',
    profileLabel: 'Profil',
    profiles: {
      economy: 'Économique (8–12Go RAM)',
      standard: 'Standard',
      workstation: 'Station de travail',
    },
    createBtn: 'Créer le jeu',
    continueBtn: 'Continuer',
    shortPromptError: 'Veuillez écrire une description plus détaillée (8 caractères minimum).',
    buildingTitle: 'Génération du projet UE5...',
    stopBtn: 'Arrêter',
    stoppedNote: 'Génération arrêtée proprement.',
    tabPhases: 'Phases (10)',
    tabReport: 'Rapport de tests',
    tabLogs: 'Journaux',
    tabAssets: 'Assets',
    noLogs: 'Aucun journal d’exécution.',
    noAssets: 'Aucun fichier FBX exporté (nécessite Blender en local).',
    noReport: 'Rapport d’acceptation indisponible.',
    openUe5: 'Ouvrir dans Unreal Engine 5',
    downloadZip: 'Télécharger le projet UE5 (.zip)',
    exportWin64: 'Exporter pour Windows',
    newGame: 'Nouveau jeu',
    completedCount: (done, total) => `${done} / ${total} phases`,
  },
};

function statusBadgeClasses(status: AcceptanceTestStatus): string {
  if (status === 'PASS') return 'text-[#4ADE80] border-[#16A34A]/40 bg-[#16A34A]/10';
  if (status === 'FAIL') return 'text-[#FCA5A5] border-[#DC2626]/40 bg-[#DC2626]/10';
  if (status === 'BLOCKED') return 'text-[#FDE68A] border-[#D97706]/40 bg-[#D97706]/10';
  return 'text-[#94A3B8] border-[#334155] bg-[#1E293B]/60';
}

export function CreateGameScreen() {
  const [lang, setLang] = useState<Language>('ar');
  const [profile, setProfile] = useState<QualityProfile>('standard');
  const [prompt, setPrompt] = useState('');
  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clarification, setClarification] =
    useState<ClarificationQuestion | null>(null);
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [progress, setProgress] = useState<GenerationProgressUpdate>({
    phases: create10ExecutionPhases(),
    logs: [],
    assets: [],
    percent: 0,
    currentPhaseKey: null,
  });
  const [result, setResult] = useState<{
    project?: GameProjectRecord;
    trace: AutonomousBuildTrace;
    nativeZipPath?: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>('phases');
  const [win64Msg, setWin64Msg] = useState<string | null>(null);
  const [packagingWin64, setPackagingWin64] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const t = UI_COPY[lang];

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const runGeneration = async (clarifications?: Record<string, string>) => {
    const trimmed = prompt.trim();
    if (trimmed.length < 8) {
      setErrorMsg(t.shortPromptError);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setIsBuilding(true);
    setErrorMsg(null);
    setWin64Msg(null);
    setProgress({
      phases: create10ExecutionPhases(),
      logs: [],
      assets: [],
      percent: 0,
      currentPhaseKey: 'ANALYZE',
    });

    try {
      const data = await generateGameProjectFlow({
        prompt: trimmed,
        economyMode: profile === 'economy',
        clarifications,
        onProgress: setProgress,
        signal: controller.signal,
      });

      if (data.needsClarification && data.clarificationQuestions?.[0]) {
        const q = data.clarificationQuestions[0];
        setClarification(q);
        setSelectedOption(q.options[0]?.value ?? '');
        return;
      }

      if (data.trace) {
        setClarification(null);
        setActiveTab('phases');
        setResult({
          project: data.project,
          trace: data.trace,
          nativeZipPath: data.nativeZipPath,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg(t.stoppedNote);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء اللعبة.',
        );
      }
    } finally {
      abortRef.current = null;
      setIsBuilding(false);
    }
  };

  const handleExportWin64 = async () => {
    if (!result?.project) return;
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
    if (!result?.project) return;
    const data = await openInUnrealFlow(result.project);
    setWin64Msg(data.message);
  };

  const resetToPrompt = () => {
    setResult(null);
    setClarification(null);
    setErrorMsg(null);
    setWin64Msg(null);
  };

  const languageBar = (
    <div className="absolute top-5 end-5 flex items-center gap-1 border border-[#1E293B] bg-[#0F1520] rounded-lg p-1" role="group" aria-label="Language">
      {(['ar', 'en', 'fr'] as Language[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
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

  // Clean Prompt Screen
  if (!result && !clarification && !isBuilding) {
    return (
      <main
        dir={t.dir}
        className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
      >
        {languageBar}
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
            <p className="text-lg md:text-xl text-[#CBD5E1]">{t.subtitle}</p>
          </div>

          <div className="text-start space-y-3">
            <label htmlFor="gameforge-prompt" className="sr-only">
              {t.promptLabel}
            </label>
            <textarea
              id="gameforge-prompt"
              rows={6}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={t.promptPlaceholder}
              className="w-full px-5 py-4 bg-[#0F1520] border border-[#1E293B] rounded-2xl text-base text-white placeholder-[#64748B] leading-relaxed focus:outline-none focus:border-[#3B82F6] resize-y"
            />

            <div className="flex items-center justify-end gap-2.5 text-xs text-[#94A3B8]">
              <label htmlFor="gameforge-profile">{t.profileLabel}</label>
              <select
                id="gameforge-profile"
                value={profile}
                onChange={(e) => setProfile(e.target.value as QualityProfile)}
                className="bg-[#0F1520] border border-[#1E293B] rounded-lg px-3 py-1.5 text-xs text-[#E2E8F0] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="economy">{t.profiles.economy}</option>
                <option value="standard">{t.profiles.standard}</option>
                <option value="workstation">{t.profiles.workstation}</option>
              </select>
            </div>
          </div>

          {errorMsg && <p className="text-sm text-[#FCA5A5]">{errorMsg}</p>}

          <button
            type="submit"
            className="mx-auto inline-flex items-center justify-center gap-2.5 px-10 py-3.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-base font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{t.createBtn}</span>
          </button>
        </form>
      </main>
    );
  }

  // Single targeted clarification question when prompt has a genuine conflict/gap
  if (clarification && !isBuilding && !result) {
    const qText = lang === 'ar' ? clarification.question.ar : clarification.question.en;
    const rText = lang === 'ar' ? clarification.reason.ar : clarification.reason.en;
    return (
      <main
        dir={t.dir}
        className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
      >
        {languageBar}
        <div className="w-full max-w-xl border border-[#1E293B] bg-[#0F1520] rounded-2xl p-8 space-y-6">
          <div className="space-y-2 text-center">
            <h1 className="font-display text-2xl font-bold text-white">
              GAMEFORGE AI
            </h1>
            <p className="text-base text-white leading-relaxed">{qText}</p>
            <p className="text-xs text-[#94A3B8]">{rText}</p>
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
                {lang === 'ar' ? opt.label.ar : opt.label.en}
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
            {t.continueBtn}
          </button>
        </div>
      </main>
    );
  }

  // Real-time 10-Phase Execution View (no fake timers)
  if (isBuilding) {
    const doneCount = progress.phases.filter(
      (p) => p.status !== 'pending' && p.status !== 'running',
    ).length;
    const activePhase = progress.phases.find((p) => p.status === 'running');
    return (
      <main
        dir={t.dir}
        className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
      >
        {languageBar}
        <div className="w-full max-w-2xl space-y-5">
          <div className="text-center space-y-2">
            <Loader2 className="w-8 h-8 text-[#3B82F6] animate-spin mx-auto" />
            <h1 className="font-display text-2xl font-bold text-white">
              {t.buildingTitle}
            </h1>
            <p className="text-xs text-[#94A3B8]">
              {activePhase
                ? `${activePhase.key} · ${activePhase.title[lang]}`
                : t.completedCount(doneCount, progress.phases.length)}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-mono text-[#94A3B8] tabular-nums" dir="ltr">
              <span>{t.completedCount(doneCount, progress.phases.length)}</span>
              <span>{progress.percent}%</span>
            </div>
            <div className="h-2 bg-[#1E293B] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2563EB] transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>

          <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[300px] overflow-y-auto">
            {progress.phases.map((p) => (
              <div key={p.key} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[#64748B] tabular-nums">
                    {String(p.index).padStart(2, '0')}
                  </span>
                  <span className="text-white truncate">{p.title[lang]}</span>
                </div>
                <span className="font-mono text-[11px] text-[#94A3B8] shrink-0">
                  {p.status}
                </span>
              </div>
            ))}
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-2 px-6 py-2.5 border border-[#DC2626]/40 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#FCA5A5] text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{t.stopBtn}</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  // Completed Result View
  const phases = result?.trace.phases ?? [];
  const report = result?.trace.acceptanceReport;
  const logs = result?.trace.executionLogs ?? [];
  const assets = result?.trace.createdAssets ?? [];

  return (
    <main
      dir={t.dir}
      className="relative min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col items-center justify-center px-6 py-12"
    >
      {languageBar}
      {result && (
        <div className="w-full max-w-3xl space-y-6">
          <div className="text-center space-y-2">
            <h1 className="font-display text-3xl font-bold text-white">
              {result.project?.name ?? 'GAMEFORGE AI'}
            </h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {lang === 'ar'
                ? result.trace.finalSummary.ar
                : result.trace.finalSummary.en}
            </p>
          </div>

          {report && (
            <div
              className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center"
              dir="ltr"
            >
              <div className="rounded-lg border border-[#16A34A]/35 bg-[#16A34A]/10 py-2">
                <div className="text-lg font-mono font-bold text-[#4ADE80] tabular-nums">
                  {report.summary.passed}
                </div>
                <div className="text-[11px] font-mono text-[#86EFAC]">PASS</div>
              </div>
              <div className="rounded-lg border border-[#DC2626]/35 bg-[#DC2626]/10 py-2">
                <div className="text-lg font-mono font-bold text-[#FCA5A5] tabular-nums">
                  {report.summary.failed}
                </div>
                <div className="text-[11px] font-mono text-[#FECACA]">FAIL</div>
              </div>
              <div className="rounded-lg border border-[#D97706]/35 bg-[#D97706]/10 py-2">
                <div className="text-lg font-mono font-bold text-[#FDE68A] tabular-nums">
                  {report.summary.blocked}
                </div>
                <div className="text-[11px] font-mono text-[#FEF08A]">BLOCKED</div>
              </div>
              <div className="rounded-lg border border-[#334155] bg-[#1E293B]/60 py-2">
                <div className="text-lg font-mono font-bold text-[#CBD5E1] tabular-nums">
                  {report.summary.notRun}
                </div>
                <div className="text-[11px] font-mono text-[#94A3B8]">NOT_RUN</div>
              </div>
            </div>
          )}

          {/* View Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[#1E293B] pb-2">
            {(
              [
                { id: 'phases', label: t.tabPhases, icon: CheckCircle2 },
                { id: 'report', label: t.tabReport, icon: ClipboardCheck },
                { id: 'logs', label: t.tabLogs, icon: Terminal },
                { id: 'assets', label: `${t.tabAssets} (${assets.length})`, icon: Box },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#94A3B8] hover:text-white hover:bg-[#0F1520]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === 'phases' && (
            <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[360px] overflow-y-auto">
              {(phases.length > 0 ? phases : []).map((phase) => (
                <div
                  key={phase.key}
                  className="px-4 py-3 flex items-start justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white flex items-center gap-2">
                      <span className="font-mono text-xs text-[#64748B] tabular-nums">
                        {String(phase.index).padStart(2, '0')}.
                      </span>
                      <span>{phase.title[lang]}</span>
                      <span className="text-[11px] font-mono text-[#64748B]" dir="ltr">
                        {phase.key}
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-0.5 text-start" dir="ltr">
                      {phase.detail}
                    </p>
                  </div>
                  <div className="shrink-0 pt-0.5">
                    {phase.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                    )}
                    {(phase.status === 'warning' || phase.status === 'skipped') && (
                      <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                    )}
                    {phase.status === 'failed' && (
                      <XCircle className="w-4 h-4 text-[#DC2626]" />
                    )}
                  </div>
                </div>
              ))}
              {phases.length === 0 &&
                result.trace.steps.map((step) => (
                  <div
                    key={step.id}
                    className="px-4 py-3 flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">
                        {step.id}. {lang === 'ar' ? step.title.ar : step.title.en}
                      </div>
                      <p className="text-xs text-[#94A3B8] mt-0.5" dir="ltr">
                        {step.detail}
                      </p>
                    </div>
                  </div>
                ))}
            </div>
          )}

          {activeTab === 'report' && (
            <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[360px] overflow-y-auto" dir="ltr">
              {report ? (
                report.tests.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3 flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-medium text-white">
                        <span className="font-mono text-[#64748B] me-2">
                          {item.id}
                        </span>
                        {item.title}
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">{item.detail}</p>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 text-[10px] font-mono rounded border ${statusBadgeClasses(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-xs text-[#94A3B8]">
                  {t.noReport}
                </div>
              )}
            </div>
          )}

          {activeTab === 'logs' && (
            <div className="border border-[#1E293B] bg-[#090C12] rounded-xl p-4 max-h-[360px] overflow-y-auto font-mono text-[11px] text-[#CBD5E1] space-y-1" dir="ltr">
              {logs.length > 0 ? (
                logs.map((line, idx) => (
                  <div key={idx} className="whitespace-pre-wrap break-all">
                    {line}
                  </div>
                ))
              ) : (
                <div className="text-center text-[#64748B] py-4">{t.noLogs}</div>
              )}
            </div>
          )}

          {activeTab === 'assets' && (
            <div className="border border-[#1E293B] bg-[#0F1520] rounded-xl divide-y divide-[#1E293B] max-h-[360px] overflow-y-auto" dir="ltr">
              {assets.length > 0 ? (
                assets.map((asset) => (
                  <div
                    key={asset.relativePath}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-white font-mono truncate">
                        {asset.fileName}
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        {asset.relativePath} · {asset.sizeBytes.toLocaleString()} bytes
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
                      {asset.importedIntoUe5 ? 'UE5 IMPORTED' : asset.nonEmpty ? 'EXPORTED' : 'EMPTY'}
                    </span>
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-xs text-[#94A3B8]">
                  {t.noAssets}
                </div>
              )}
            </div>
          )}

          {win64Msg && (
            <div
              className="border border-[#D97706]/35 bg-[#D97706]/10 rounded-xl p-4 text-xs text-[#FDE68A]"
              dir="ltr"
            >
              {win64Msg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            {result.project &&
              (isTauriDesktop() ? (
                <button
                  type="button"
                  onClick={handleOpenInUnreal}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>{t.openUe5}</span>
                </button>
              ) : (
                <a
                  href={`/api/projects/${encodeURIComponent(result.project.slug)}/export-zip`}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>{t.downloadZip}</span>
                </a>
              ))}

            {result.project && (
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
                <span>{t.exportWin64}</span>
              </button>
            )}

            <button
              type="button"
              onClick={resetToPrompt}
              className="inline-flex items-center gap-2 px-5 py-3 border border-[#1E293B] hover:bg-[#141C2B] text-[#CBD5E1] text-sm font-medium rounded-xl transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t.newGame}</span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
