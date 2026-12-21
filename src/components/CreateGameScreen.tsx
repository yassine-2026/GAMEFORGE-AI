import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Layers,
  Loader2,
  Package,
  Pencil,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  create10ExecutionPhases,
  deleteProjectFlow,
  exportWin64Flow,
  fetchProjectFileContent,
  generateGameProjectFlow,
  getProjectDetailFlow,
  getSystemCompatibilitySummary,
  isTauriDesktop,
  listSavedProjectsFlow,
  loadJobStateFlow,
  modifyGameProjectFlow,
  openFolderFlow,
  openInUnrealFlow,
  resumeJobFlow,
  scanAssetVaultFlow,
  subscribeTauriEvents,
  type GenerationProgressUpdate,
  type SavedProjectSummary,
  type SystemCompatibilitySummary,
} from '../core/runtimeClient';
import type { VaultManifest } from '../core/assetLibrary';
import type {
  AcceptanceTestReport,
  AcceptanceTestStatus,
  AICallRecord,
  AssetVerificationRecord,
  AutonomousBuildTrace,
  BackgroundJobRecord,
  ClarificationQuestion,
  ExecutionPhaseRecord,
  Language,
  PolyHavenDownloadProgress,
} from '../core/types';
import { STUDIO_UI_COPY, type StudioQualityProfile } from '../core/uiCopy';

type ResultTab = 'phases' | 'report' | 'files' | 'ai' | 'assets' | 'logs';

interface CreateGameScreenProps {
  lang?: Language;
  onChangeLang?: (lang: Language) => void;
}

function acceptanceBadgeStyle(status: AcceptanceTestStatus): string {
  if (status === 'PASS') return 'text-[#4ADE80] border-[#16A34A]/35 bg-[#16A34A]/10';
  if (status === 'FAIL') return 'text-[#FCA5A5] border-[#DC2626]/35 bg-[#DC2626]/10';
  if (status === 'BLOCKED') return 'text-[#FDE68A] border-[#D97706]/35 bg-[#D97706]/10';
  return 'text-[#94A3B8] border-white/10 bg-white/[0.03]';
}

export function CreateGameScreen({
  lang: controlledLang,
  onChangeLang,
}: CreateGameScreenProps) {
  const [internalLang, setInternalLang] = useState<Language>('ar');
  const lang = controlledLang ?? internalLang;
  const setLang = onChangeLang ?? setInternalLang;
  const t = STUDIO_UI_COPY[lang];

  const [prompt, setPrompt] = useState('');
  const [profile, setProfile] = useState<StudioQualityProfile>('standard');
  const [editingProject, setEditingProject] = useState<SavedProjectSummary | null>(null);

  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clarifications, setClarifications] = useState<ClarificationQuestion[] | null>(null);
  const [clarificationAnswers, setClarificationAnswers] = useState<Record<string, string>>({});

  const [phases, setPhases] = useState<ExecutionPhaseRecord[]>(create10ExecutionPhases());
  const [progressPercent, setProgressPercent] = useState(0);
  const [liveStatusDetail, setLiveStatusDetail] = useState('');
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [liveAssets, setLiveAssets] = useState<AssetVerificationRecord[]>([]);
  const [liveAiCalls, setLiveAiCalls] = useState<AICallRecord[]>([]);
  const [polyHavenDl, setPolyHavenDl] = useState<PolyHavenDownloadProgress | null>(null);

  const [savedGames, setSavedGames] = useState<SavedProjectSummary[]>([]);
  const [incompleteJob, setIncompleteJob] = useState<BackgroundJobRecord | null>(null);
  const [inspectedSlug, setInspectedSlug] = useState<string | null>(null);
  const [inspectedDetail, setInspectedDetail] = useState<{
    files: Array<{ relativePath: string; sizeBytes: number }>;
    trace: AutonomousBuildTrace | null;
    acceptanceReport: AcceptanceTestReport | null;
  } | null>(null);
  const [resultTab, setResultTab] = useState<ResultTab>('phases');
  const [selectedFile, setSelectedFile] = useState<{ relativePath: string; content: string } | null>(null);

  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [compat, setCompat] = useState<SystemCompatibilitySummary | null>(null);
  const [vaultManifest, setVaultManifest] = useState<VaultManifest | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshSavedGames = async (autoInspectSlug?: string) => {
    const list = await listSavedProjectsFlow().catch(() => []);
    setSavedGames(list);
    if (autoInspectSlug) {
      setInspectedSlug(autoInspectSlug);
      const detail = await getProjectDetailFlow(autoInspectSlug).catch(() => null);
      if (detail) {
        setInspectedDetail({
          files: detail.files,
          trace: detail.trace,
          acceptanceReport: detail.acceptanceReport,
        });
      }
    }
  };

  useEffect(() => {
    getSystemCompatibilitySummary()
      .then((summary) => {
        setCompat(summary);
        if (summary?.economyRecommended) {
          setProfile('economy');
        }
      })
      .catch(() => undefined);

    void refreshSavedGames();
    scanAssetVaultFlow().then(setVaultManifest).catch(() => undefined);
    loadJobStateFlow()
      .then((res) => {
        if (res.incompleteJobs.length > 0) {
          setIncompleteJob(res.incompleteJobs[0]);
        }
      })
      .catch(() => undefined);

    const unsubscribe = subscribeTauriEvents({
      onPolyHavenProgress: (p) => {
        setPolyHavenDl(p.status === 'downloading' ? p : null);
      },
      onTrayAction: (action) => {
        if (action === 'new_game') {
          setEditingProject(null);
          composerRef.current?.focus();
        }
      },
    });
    return unsubscribe;
  }, []);

  const handleProgressUpdate = (update: GenerationProgressUpdate) => {
    setPhases(update.phases);
    setProgressPercent(update.percent);
    if (update.detail) {
      setLiveStatusDetail(update.detail);
    }
    setLiveLogs(update.logs);
    if (update.assets.length > 0) {
      setLiveAssets(update.assets);
    }
    if (update.aiCalls) {
      setLiveAiCalls(update.aiCalls);
    }
  };

  const handleSubmit = async (explicitClarifications?: Record<string, string>) => {
    const trimmed = prompt.trim();
    const minLen = editingProject ? 4 : 8;
    if (trimmed.length < minLen) {
      setErrorMsg(t.shortPromptError);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setErrorMsg(null);
    setActionMessage(null);
    setIsBuilding(true);
    setPhases(create10ExecutionPhases());
    setProgressPercent(2);
    setLiveStatusDetail(editingProject ? t.modifyingTitle : t.buildingTitle);
    setLiveLogs([]);
    setLiveAssets([]);
    setLiveAiCalls([]);
    setSelectedFile(null);
    setResultTab('phases');

    try {
      const response = editingProject
        ? await modifyGameProjectFlow({
            projectSlug: editingProject.slug,
            modificationPrompt: trimmed,
            existingProject: editingProject,
            economyMode: profile === 'economy',
            signal: controller.signal,
            onProgress: handleProgressUpdate,
          })
        : await generateGameProjectFlow({
            prompt: trimmed,
            economyMode: profile === 'economy',
            clarifications: explicitClarifications,
            signal: controller.signal,
            onProgress: handleProgressUpdate,
          });

      if (response.needsClarification && response.clarificationQuestions?.length) {
        setClarifications(response.clarificationQuestions);
        setIsBuilding(false);
        return;
      }

      setClarifications(null);
      if (response.project) {
        if (response.trace) {
          if (response.trace.phases) setPhases(response.trace.phases);
          if (response.trace.executionLogs) setLiveLogs(response.trace.executionLogs);
          if (response.trace.createdAssets) setLiveAssets(response.trace.createdAssets);
          setLiveAiCalls(response.trace.aiCalls ?? []);
        }
        setProgressPercent(100);
        setEditingProject(null);
        setPrompt('');
        await refreshSavedGames(response.project.slug);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg(t.stoppedNote);
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      setIsBuilding(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleInspectToggle = async (slug: string) => {
    if (inspectedSlug === slug) {
      setInspectedSlug(null);
      setInspectedDetail(null);
      setSelectedFile(null);
      return;
    }
    setInspectedSlug(slug);
    setSelectedFile(null);
    setResultTab('phases');
    const detail = await getProjectDetailFlow(slug).catch(() => null);
    if (detail) {
      setInspectedDetail({
        files: detail.files,
        trace: detail.trace,
        acceptanceReport: detail.acceptanceReport,
      });
    }
  };

  const handleEnterModifyMode = (game: SavedProjectSummary) => {
    setEditingProject(game);
    setPrompt('');
    setErrorMsg(null);
    setClarifications(null);
    composerRef.current?.focus();
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleConfirmDelete = async (slug: string) => {
    const ok = await deleteProjectFlow(slug).catch(() => false);
    setConfirmDeleteSlug(null);
    if (ok) {
      if (inspectedSlug === slug) {
        setInspectedSlug(null);
        setInspectedDetail(null);
      }
      if (editingProject?.slug === slug) {
        setEditingProject(null);
      }
      await refreshSavedGames();
    }
  };

  const handleExportWin64 = async (game: SavedProjectSummary) => {
    setActionMessage(null);
    try {
      const res = await exportWin64Flow(game);
      setActionMessage({ ok: res.ok, text: res.message });
    } catch (err) {
      setActionMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleOpenInUnreal = async (game: SavedProjectSummary) => {
    setActionMessage(null);
    try {
      const res = await openInUnrealFlow(game);
      setActionMessage({ ok: res.ok, text: res.message });
    } catch (err) {
      setActionMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleOpenFolder = async (targetPath: string) => {
    setActionMessage(null);
    const res = await openFolderFlow(targetPath).catch((err) => ({
      ok: false,
      path: undefined as string | undefined,
      message: err instanceof Error ? err.message : String(err),
    }));
    if (!res.ok && res.message) {
      setActionMessage({ ok: false, text: res.message });
    } else if (res.ok && res.path) {
      setActionMessage({ ok: true, text: res.path });
    }
  };

  const handleOpenFile = async (slug: string, relPath: string) => {
    try {
      const fileData = await fetchProjectFileContent(slug, relPath);
      setSelectedFile(fileData);
    } catch (err) {
      setSelectedFile({
        relativePath: relPath,
        content: err instanceof Error ? err.message : 'Unable to read file.',
      });
    }
  };

  const handleResumeJob = async () => {
    if (!incompleteJob) return;
    const job = incompleteJob;
    setIncompleteJob(null);
    if (!isTauriDesktop()) {
      const res = await resumeJobFlow(job).catch(() => ({ started: false, message: 'Resume unavailable.' }));
      setActionMessage({ ok: res.started, text: res.message });
      return;
    }
    if (job.prompt) {
      setPrompt(job.prompt);
      composerRef.current?.focus();
    }
  };

  const completedPhases = phases.filter((p) => p.status === 'completed').length;

  return (
    <div dir={t.dir} className="min-h-screen bg-[#070A10] text-[#E6EDF7] flex flex-col justify-between">
      {/* Clean Minimal Top Bar */}
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#070A10]/90 backdrop-blur-md px-4 sm:px-6 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-block w-2 h-2 rounded-full bg-[#3B82F6]" aria-hidden="true" />
              <span className="font-semibold tracking-tight text-sm sm:text-base text-white">
                GAMEFORGE AI
              </span>
            </div>

            {compat && (
              <div className="hidden md:flex items-center gap-2 text-xs text-[#8B98B0] truncate tabular-nums">
                <span className={compat.ue5Found ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                  {compat.ue5Found ? `UE ${compat.ue5Version}` : 'UE5 missing'}
                </span>
                <span>·</span>
                <span className={compat.blenderFound ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                  {compat.blenderFound ? 'Blender OK' : 'Blender missing'}
                </span>
                <span>·</span>
                <span className={compat.ollamaRunning ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>
                  {compat.ollamaRunning ? 'Ollama OK' : 'Ollama offline'}
                </span>
                <span>·</span>
                <span className="truncate max-w-[200px]">
                  {compat.totalRamGb}GB · {compat.vramGb}GB VRAM
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleOpenFolder('vault')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.06] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>{t.openVault}</span>
              {vaultManifest && vaultManifest.entries.length > 0 && (
                <span className="text-[11px] text-[#64748B] tabular-nums">
                  ({vaultManifest.entries.length})
                </span>
              )}
            </button>

            <div className="flex items-center gap-1 text-xs">
              {(['ar', 'en', 'fr'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                    lang === code
                      ? 'bg-[#2563EB] text-white font-medium'
                      : 'text-[#8B98B0] hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content: ONLY (1) Single Prompt Composer + (2) Saved & Active Games */}
      <main className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8 flex-1">
        {/* Incomplete Background Job Banner */}
        {incompleteJob && (
          <div className="rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/[0.07] px-4 py-3 flex flex-wrap items-center justify-between gap-3 gf-fade-up">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-medium text-white">{t.resumeBannerTitle}</p>
              <p className="text-xs text-[#94A3B8] truncate">
                {incompleteJob.title} · {incompleteJob.detail}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResumeJob}
                className="px-3 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#3B82F6] text-xs font-medium text-white transition-colors"
              >
                {t.resumeBtn}
              </button>
              <button
                type="button"
                onClick={() => setIncompleteJob(null)}
                className="px-3 py-1.5 rounded-md border border-white/[0.08] text-xs text-[#94A3B8] hover:text-white transition-colors"
              >
                {t.dismissBtn}
              </button>
            </div>
          </div>
        )}

        {/* (1) SINGLE PROMPT COMPOSER */}
        <section className="rounded-xl border border-white/[0.08] bg-[#0D121B] p-5 sm:p-6 shadow-xl space-y-4 gf-fade-up">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {editingProject ? (
                <Pencil className="w-4 h-4 text-[#60A5FA]" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#60A5FA]" />
              )}
              <h1 className="text-lg sm:text-xl font-semibold text-white">
                {editingProject ? t.modifySubtitle(editingProject.name) : t.subtitle}
              </h1>
            </div>

            {editingProject && (
              <button
                type="button"
                onClick={() => {
                  setEditingProject(null);
                  setPrompt('');
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white border border-white/[0.08] rounded-md px-2.5 py-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t.newGameModeBtn}</span>
              </button>
            )}
          </div>

          <textarea
            ref={composerRef}
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={editingProject ? t.modifyPlaceholder : t.promptPlaceholder}
            aria-label={editingProject ? t.modifyPromptLabel : t.promptLabel}
            disabled={isBuilding}
            className="w-full rounded-lg border border-white/[0.09] bg-[#070A10] px-4 py-3 text-sm text-white placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] transition-colors resize-y disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="gf-profile-select" className="text-xs text-[#8B98B0]">
                {t.profileLabel}:
              </label>
              <select
                id="gf-profile-select"
                value={profile}
                onChange={(e) => setProfile(e.target.value as StudioQualityProfile)}
                disabled={isBuilding}
                className="rounded-lg border border-white/[0.09] bg-[#070A10] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="economy">{t.profiles.economy}</option>
                <option value="standard">{t.profiles.standard}</option>
                <option value="workstation">{t.profiles.workstation}</option>
              </select>
            </div>

            <button
              type="button"
              disabled={isBuilding}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-sm font-medium text-white shadow-lg shadow-blue-950/40 transition-all cursor-pointer"
            >
              {isBuilding ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : editingProject ? (
                <Pencil className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>{editingProject ? t.applyModifyBtn : t.createBtn}</span>
            </button>
          </div>

          {errorMsg && (
            <p className="text-xs text-[#FCA5A5] pt-1">{errorMsg}</p>
          )}

          {/* Single Clarification Card when Prompt is Ambiguous */}
          {clarifications && clarifications.length > 0 && !isBuilding && (
            <div className="rounded-lg border border-[#D97706]/35 bg-[#D97706]/[0.07] p-4 space-y-3 gf-fade-up">
              {clarifications.map((q) => (
                <div key={q.id} className="space-y-2">
                  <p className="text-xs font-medium text-[#FDE68A]">
                    {lang === 'ar' ? q.question.ar : q.question.en}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {q.options.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setClarificationAnswers((prev) => ({ ...prev, [q.id]: opt.value }))
                        }
                        className={`px-3 py-1.5 rounded-md border text-xs transition-colors ${
                          clarificationAnswers[q.id] === opt.value
                            ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-white'
                            : 'border-white/[0.08] bg-[#070A10] text-[#CBD5E1] hover:border-white/25'
                        }`}
                      >
                        {lang === 'ar' ? opt.label.ar : opt.label.en}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() => void handleSubmit(clarificationAnswers)}
                className="px-4 py-2 rounded-md bg-[#2563EB] hover:bg-[#3B82F6] text-xs font-medium text-white transition-colors"
              >
                {t.continueBtn}
              </button>
            </div>
          )}

          {/* Live Animated Build / Modify Progress Card */}
          {isBuilding && (
            <div className="rounded-lg border border-white/[0.07] bg-[#070A10] p-4 space-y-3 gf-fade-up">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-[#3B82F6] gf-live-dot shrink-0" />
                  <span className="text-sm font-medium text-white truncate">
                    {liveStatusDetail || (editingProject ? t.modifyingTitle : t.buildingTitle)}
                  </span>
                </div>
                <span className="text-xs font-mono text-[#60A5FA] tabular-nums shrink-0">
                  {t.completedCount(completedPhases, phases.length)} · {progressPercent}%
                </span>
              </div>

              <div className="w-full h-2 bg-white/[0.06] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3B82F6] gf-shimmer-bar transition-all duration-300"
                  style={{ width: `${Math.max(4, progressPercent)}%` }}
                />
              </div>

              {polyHavenDl && (
                <div className="text-[11px] font-mono text-[#93C5FD] tabular-nums">
                  Poly Haven CC0: {polyHavenDl.assetName} ({polyHavenDl.percent}%)
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[11px]">
                {phases.map((p) => (
                  <div
                    key={p.key}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 truncate ${
                      p.status === 'completed'
                        ? 'border-[#16A34A]/30 bg-[#16A34A]/10 text-[#86EFAC]'
                        : p.status === 'running'
                          ? 'border-[#3B82F6]/40 bg-[#3B82F6]/10 text-[#93C5FD]'
                          : p.status === 'failed'
                            ? 'border-[#DC2626]/30 bg-[#DC2626]/10 text-[#FCA5A5]'
                            : 'border-white/[0.05] bg-[#0B0F17] text-[#64748B]'
                    }`}
                  >
                    {p.status === 'completed' ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : p.status === 'running' ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : p.status === 'failed' ? (
                      <XCircle className="w-3 h-3 shrink-0" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-50 shrink-0" />
                    )}
                    <span className="truncate">{p.title[lang]}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#64748B]">{t.trayNote}</span>
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-xs text-[#FCA5A5] transition-colors"
                >
                  <Square className="w-3 h-3" />
                  <span>{t.stopBtn}</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Inline Action Feedback Message */}
        {actionMessage && (
          <div
            className={`rounded-lg border px-4 py-2.5 text-xs gf-fade-up ${
              actionMessage.ok
                ? 'border-[#16A34A]/35 bg-[#16A34A]/10 text-[#86EFAC]'
                : 'border-[#D97706]/35 bg-[#D97706]/10 text-[#FDE68A]'
            }`}
          >
            {actionMessage.text}
          </div>
        )}

        {/* (2) SAVED & ACTIVE GAMES CARDS */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium uppercase tracking-wider text-[#94A3B8]">
              {t.savedGamesHeading} ({savedGames.length})
            </h2>
          </div>

          {savedGames.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.08] bg-[#0D121B]/50 p-8 text-center text-xs text-[#64748B]">
              {t.noSavedGames}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {savedGames.map((game) => {
                const isInspected = inspectedSlug === game.slug;
                const isReady = Boolean(game.trace?.readyForWin64Play);
                const qualityLabel = game.trace?.qualityTier ?? 'Prototype';
                const assetMode = game.trace?.assetSourceMode ?? 'procedural_fallback';
                const detailPhases =
                  isInspected && inspectedDetail?.trace?.phases
                    ? inspectedDetail.trace.phases
                    : game.trace?.phases ?? phases;
                const detailReport =
                  isInspected ? inspectedDetail?.acceptanceReport ?? game.acceptanceReport ?? null : null;
                const detailFiles = isInspected ? inspectedDetail?.files ?? [] : [];
                const detailLogs =
                  isInspected && inspectedDetail?.trace?.executionLogs
                    ? inspectedDetail.trace.executionLogs
                    : liveLogs;
                const detailAssets =
                  isInspected && inspectedDetail?.trace?.createdAssets
                    ? inspectedDetail.trace.createdAssets
                    : liveAssets;
                const detailAi =
                  isInspected && inspectedDetail?.trace?.aiCalls
                    ? inspectedDetail.trace.aiCalls
                    : liveAiCalls;

                return (
                  <article
                    key={game.slug}
                    className="rounded-xl border border-white/[0.08] bg-[#0D121B] p-5 space-y-4 transition-colors hover:border-white/[0.14] gf-fade-up"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h3 className="text-base font-semibold text-white">{game.name}</h3>
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs ${
                              isReady ? 'text-[#4ADE80]' : 'text-[#FBBF24]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isReady ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                              }`}
                            />
                            {isReady ? t.statusReady : t.statusNeedsAttention}
                          </span>
                        </div>

                        <p className="text-xs text-[#8B98B0] tabular-nums">
                          {game.specification.genre} · {qualityLabel} · {assetMode} · {game.fileCount} files
                        </p>

                        <p className="text-xs text-[#94A3B8] line-clamp-2 pt-0.5">
                          {game.specification.originalPrompt}
                        </p>
                      </div>

                      {/* Card Quick Actions */}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleEnterModifyMode(game)}
                          disabled={isBuilding}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB]/15 border border-[#3B82F6]/30 hover:bg-[#2563EB]/25 text-xs font-medium text-[#93C5FD] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{t.modifyBtn}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleInspectToggle(game.slug)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.09] bg-white/[0.02] hover:bg-white/[0.06] text-xs text-white transition-colors cursor-pointer"
                        >
                          {isInspected ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          <span>{isInspected ? t.hideInspectBtn : t.inspectBtn}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleOpenFolder(game.rootPath)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] hover:bg-white/[0.05] text-xs text-[#CBD5E1] transition-colors cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>{t.openFolder}</span>
                        </button>

                        {confirmDeleteSlug === game.slug ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleConfirmDelete(game.slug)}
                              className="px-2.5 py-1.5 rounded-md bg-[#DC2626] hover:bg-[#EF4444] text-xs font-medium text-white transition-colors cursor-pointer"
                            >
                              {t.confirmDeleteBtn}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSlug(null)}
                              className="px-2.5 py-1.5 rounded-md border border-white/[0.1] text-xs text-[#94A3B8] hover:text-white transition-colors cursor-pointer"
                            >
                              {t.cancelDeleteBtn}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSlug(game.slug)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/[0.08] hover:border-[#DC2626]/40 hover:text-[#FCA5A5] text-xs text-[#8B98B0] transition-colors cursor-pointer"
                            aria-label={`${t.deleteBtn} ${game.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Collapsible Project Inspector Drawer */}
                    {isInspected && (
                      <div className="pt-4 border-t border-white/[0.06] space-y-4 gf-fade-up">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1 border-b border-white/[0.06] pb-1">
                            {(
                              [
                                ['phases', t.tabPhases, Layers],
                                ['report', t.tabReport, ShieldCheck],
                                ['files', t.tabFiles, FileCode2],
                                ['ai', t.tabAi, Cpu],
                                ['assets', t.tabAssets, Box],
                                ['logs', t.tabLogs, Terminal],
                              ] as Array<[ResultTab, string, typeof Layers]>
                            ).map(([key, label, Icon]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setResultTab(key)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors border-b-2 cursor-pointer ${
                                  resultTab === key
                                    ? 'border-[#3B82F6] text-white font-medium'
                                    : 'border-transparent text-[#8B98B0] hover:text-white'
                                }`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                                <span>{label}</span>
                              </button>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleOpenInUnreal(game)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs text-white transition-colors cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>{t.openUe5}</span>
                            </button>

                            {!isTauriDesktop() && (
                              <a
                                href={`/api/projects/${encodeURIComponent(game.slug)}/export-zip`}
                                download
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs text-white transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                <span>{t.downloadZip}</span>
                              </a>
                            )}

                            <button
                              type="button"
                              onClick={() => void handleExportWin64(game)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07] text-xs text-white transition-colors cursor-pointer"
                            >
                              <Package className="w-3 h-3" />
                              <span>{t.exportWin64}</span>
                            </button>
                          </div>
                        </div>

                        {resultTab === 'phases' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {detailPhases.map((p) => (
                              <div
                                key={p.key}
                                className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.05] bg-[#070A10] px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-white">
                                    {p.index}. {p.title[lang]}
                                  </div>
                                  {p.detail && (
                                    <div className="text-[11px] text-[#8B98B0] break-words">{p.detail}</div>
                                  )}
                                </div>
                                {p.status === 'completed' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" />
                                ) : p.status === 'failed' ? (
                                  <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {resultTab === 'report' && (
                          detailReport ? (
                            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                              <div className="text-xs text-[#94A3B8] tabular-nums">
                                {detailReport.summary.passed} PASS · {detailReport.summary.failed} FAIL ·{' '}
                                {detailReport.summary.blocked} BLOCKED · {detailReport.summary.notRun} NOT_RUN
                              </div>
                              {detailReport.tests.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex items-start justify-between gap-3 rounded-lg border border-white/[0.05] bg-[#070A10] px-3 py-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-white">{item.title}</div>
                                    <div className="text-[11px] text-[#8B98B0] break-words">{item.detail}</div>
                                  </div>
                                  <span
                                    className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-mono ${acceptanceBadgeStyle(
                                      item.status,
                                    )}`}
                                  >
                                    {item.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-[#64748B]">{t.noReport}</p>
                          )
                        )}

                        {resultTab === 'files' && (
                          detailFiles.length > 0 ? (
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                              <div className="md:col-span-5 max-h-72 overflow-y-auto rounded-lg border border-white/[0.06] bg-[#070A10] divide-y divide-white/[0.04]">
                                {detailFiles.map((f) => (
                                  <button
                                    key={f.relativePath}
                                    type="button"
                                    onClick={() => void handleOpenFile(game.slug, f.relativePath)}
                                    className={`w-full text-start px-3 py-2 text-xs font-mono truncate transition-colors cursor-pointer ${
                                      selectedFile?.relativePath === f.relativePath
                                        ? 'bg-[#3B82F6]/15 text-[#93C5FD]'
                                        : 'text-[#CBD5E1] hover:bg-white/[0.03]'
                                    }`}
                                  >
                                    {f.relativePath}
                                  </button>
                                ))}
                              </div>
                              <div className="md:col-span-7 max-h-72 overflow-auto rounded-lg border border-white/[0.06] bg-[#070A10] p-3">
                                {selectedFile ? (
                                  <div className="space-y-2">
                                    <div className="text-xs font-mono text-[#60A5FA] border-b border-white/[0.06] pb-1.5">
                                      {selectedFile.relativePath}
                                    </div>
                                    <pre className="text-[11px] font-mono text-[#CBD5E1] whitespace-pre-wrap break-words">
                                      {selectedFile.content}
                                    </pre>
                                  </div>
                                ) : (
                                  <p className="text-xs text-[#64748B]">{t.selectFilePrompt}</p>
                                )}
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-[#64748B]">{t.noFiles}</p>
                          )
                        )}

                        {resultTab === 'ai' && (
                          detailAi.length > 0 ? (
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                              {detailAi.map((c, idx) => (
                                <div
                                  key={`${c.task}-${idx}`}
                                  className="rounded-lg border border-white/[0.05] bg-[#070A10] px-3 py-2 text-xs flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <span className="font-mono text-white">{c.modelTag}</span> ·{' '}
                                    <span className="text-[#8B98B0]">{c.task}</span>
                                    {c.error && <div className="text-[11px] text-[#FCA5A5]">{c.error}</div>}
                                  </div>
                                  <span className="font-mono text-[11px] text-[#94A3B8]">{c.status}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-[#64748B]">{t.noAiCalls}</p>
                          )
                        )}

                        {resultTab === 'assets' && (
                          detailAssets.length > 0 ? (
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                              {detailAssets.map((a) => (
                                <div
                                  key={a.relativePath}
                                  className="rounded-lg border border-white/[0.05] bg-[#070A10] px-3 py-2 text-xs flex items-center justify-between gap-2 tabular-nums"
                                >
                                  <span className="font-mono text-white">{a.relativePath}</span>
                                  <span className="text-[#8B98B0]">
                                    {(a.sizeBytes / 1024).toFixed(1)} KB · {a.importedIntoUe5 ? 'UE5 Imported' : 'FBX Ready'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-[#64748B]">{t.noAssets}</p>
                          )
                        )}

                        {resultTab === 'logs' && (
                          detailLogs.length > 0 ? (
                            <pre className="max-h-64 overflow-auto rounded-lg border border-white/[0.06] bg-[#070A10] p-3 font-mono text-[11px] text-[#94A3B8] whitespace-pre-wrap">
                              {detailLogs.join('\n')}
                            </pre>
                          ) : (
                            <p className="text-xs text-[#64748B]">{t.noLogs}</p>
                          )
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* (3) SUBTLE FOOTER: Poly Haven CC0 Credit + Asset Vault Shortcut */}
      <footer className="w-full border-t border-white/[0.05] px-4 sm:px-6 py-4 text-xs text-[#64748B]">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <a
            href="https://polyhaven.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 hover:text-[#CBD5E1] transition-colors"
          >
            <span>{t.polyHavenCredit}</span>
            <ExternalLink className="w-3 h-3" />
          </a>

          <button
            type="button"
            onClick={() => handleOpenFolder('vault')}
            className="inline-flex items-center gap-1.5 hover:text-[#CBD5E1] transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{t.openVault}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
