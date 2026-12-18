import fs from 'node:fs';
import path from 'node:path';
import type { InstallerStageResult, InstallStateRecord } from './types';

export interface InstallerStageDefinition {
  id: number;
  key: string;
  title: {
    ar: string;
    en: string;
  };
  estimatedSizeGb?: number;
  requiresLicenseConsent?: boolean;
}

export const INSTALLER_STAGES: InstallerStageDefinition[] = [
  {
    id: 1,
    key: 'os_check',
    title: { ar: 'فحص نظام Windows', en: 'Verify Windows Operating System' },
  },
  {
    id: 2,
    key: 'cpu_check',
    title: { ar: 'اكتشاف المعالج', en: 'Detect Processor (CPU)' },
  },
  {
    id: 3,
    key: 'ram_check',
    title: { ar: 'اكتشاف ذاكرة RAM', en: 'Detect System Memory (RAM)' },
  },
  {
    id: 4,
    key: 'gpu_check',
    title: { ar: 'اكتشاف بطاقة الرسوميات GPU', en: 'Detect Graphics Card (GPU)' },
  },
  {
    id: 5,
    key: 'vram_check',
    title: { ar: 'اكتشاف ذاكرة VRAM', en: 'Detect Video Memory (VRAM)' },
  },
  {
    id: 6,
    key: 'cuda_check',
    title: { ar: 'اكتشاف دعم NVIDIA CUDA', en: 'Detect NVIDIA CUDA Support' },
  },
  {
    id: 7,
    key: 'storage_check',
    title: { ar: 'فحص مساحة التخزين', en: 'Check Available Storage Space' },
  },
  {
    id: 8,
    key: 'hardware_profile',
    title: { ar: 'تحديد الإعدادات المناسبة للجهاز', en: 'Select Optimal Hardware Configuration' },
  },
  {
    id: 9,
    key: 'software_prereqs',
    title: { ar: 'تثبيت المتطلبات الضرورية', en: 'Verify Essential Prerequisites' },
    estimatedSizeGb: 0.4,
  },
  {
    id: 10,
    key: 'ollama_install',
    title: { ar: 'تثبيت أو اكتشاف Ollama', en: 'Detect / Install Ollama Runtime' },
    estimatedSizeGb: 0.6,
  },
  {
    id: 11,
    key: 'planner_model',
    title: { ar: 'تنزيل نموذج فهم البرومبت والتخطيط', en: 'Download Open-Source Planning Model' },
    estimatedSizeGb: 4.7,
  },
  {
    id: 12,
    key: 'coder_model',
    title: { ar: 'تنزيل نموذج البرمجة مفتوح المصدر', en: 'Download Open-Source Coding Model' },
    estimatedSizeGb: 4.7,
  },
  {
    id: 13,
    key: 'model_integrity',
    title: { ar: 'التحقق من سلامة النماذج وتنزيلاتها', en: 'Verify Model Integrity & Checksums' },
  },
  {
    id: 14,
    key: 'unreal_engine',
    title: { ar: 'تثبيت أو اكتشاف Unreal Engine 5 من المصدر الرسمي', en: 'Detect / Configure Official Unreal Engine 5' },
    estimatedSizeGb: 42.0,
    requiresLicenseConsent: true,
  },
  {
    id: 15,
    key: 'blender_install',
    title: { ar: 'تثبيت أو اكتشاف Blender', en: 'Detect / Install Blender' },
    estimatedSizeGb: 0.8,
  },
  {
    id: 16,
    key: 'cpp_toolchain',
    title: { ar: 'إعداد أدوات C++ وبيئة تطوير Unreal', en: 'Configure C++ & Unreal Build Tools' },
    estimatedSizeGb: 6.5,
  },
  {
    id: 17,
    key: 'project_env',
    title: { ar: 'إعداد نظام إنشاء المشاريع', en: 'Initialize Project Generation Engine' },
  },
  {
    id: 18,
    key: 'qa_repair_env',
    title: { ar: 'إعداد نظام الاختبار والبناء والإصلاح', en: 'Initialize Build, QA & AUTO FIX Systems' },
  },
  {
    id: 19,
    key: 'connectivity_test',
    title: { ar: 'اختبار الاتصال بين جميع المكونات', en: 'Test Integration Across All Components' },
  },
  {
    id: 20,
    key: 'readiness_check',
    title: { ar: 'التحقق من جاهزية المنظومة', en: 'Confirm Full System Readiness' },
  },
];

export function createInitialInstallerStages(): InstallerStageResult[] {
  const now = new Date().toISOString();
  return INSTALLER_STAGES.map((stage) => ({
    id: stage.id,
    key: stage.key,
    title: stage.title,
    status: 'pending',
    progressPercent: 0,
    detail: '',
    sizeRequiredGb: stage.estimatedSizeGb,
    canRetry: true,
    timestamp: now,
  }));
}

export function loadInstallState(stateFilePath: string): InstallStateRecord | null {
  try {
    if (!fs.existsSync(stateFilePath)) {
      return null;
    }
    const raw = fs.readFileSync(stateFilePath, 'utf8');
    const parsed = JSON.parse(raw) as InstallStateRecord;
    if (parsed.schemaVersion === '1.0' && Array.isArray(parsed.stages)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveInstallState(stateFilePath: string, state: InstallStateRecord): void {
  const dir = path.dirname(stateFilePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFilePath, JSON.stringify(state, null, 2), 'utf8');
}
