import type { Language } from './types';

export interface InstallerCopy {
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
  trayHint: string;
  detailsToggleShow: string;
  detailsToggleHide: string;
  epicTitle: string;
  epicDesc: string;
  epicBtn: string;
  epicSite: string;
  economyTip: string;
  readinessHeading: string;
  unsignedNotice: string;
  signingLabel: string;
  polyHavenCredit: string;
}

export const INSTALLER_UI_COPY: Record<Language, InstallerCopy> = {
  ar: {
    dir: 'rtl',
    subtitle: 'استوديو محلي لصناعة ألعاب Unreal Engine 5 باستخدام الذكاء الاصطناعي وأصول CC0.',
    economyLabel: 'الوضع الاقتصادي (نماذج 3B للأجهزة 8–12GB RAM)',
    installBtn: 'ابدأ التحميل والتجهيز',
    scanningTitle: 'جاري تنزيل وتجهيز مكونات الاستوديو ومكتبة الأصول...',
    readyTitle: 'جميع المكونات جاهزة. جاري الدخول إلى الاستوديو...',
    verifiedCount: (done) => `تم إتمام ${done} من أصل 20 خطوة.`,
    cancelBtn: 'إلغاء',
    cancelledMsg: 'تم إيقاف التجهيز بأمان بناءً على طلبك.',
    retryBtn: 'إعادة المحاولة',
    rescanBtn: 'إعادة الفحص',
    winBundleBtn: 'تنزيل حزمة Windows (.zip)',
    continueBtn: 'الدخول إلى الاستوديو',
    trayHint: 'يمكن إغلاق النافذة إلى شريط المهام مع استمرار التنزيل والتجهيز في الخلفية.',
    detailsToggleShow: 'عرض التفاصيل والسجل',
    detailsToggleHide: 'إخفاء التفاصيل',
    epicTitle: 'يتطلب تثبيت Unreal Engine 5 ترخيص Epic Games الرسمي',
    epicDesc: 'تثبيت UE5 يتم مباشرة عبر حسابك في Epic Games Launcher الرسمي ولا يتم تجاوزه تلقائياً.',
    epicBtn: 'فتح Epic Games Launcher',
    epicSite: 'موقع Unreal Engine 5',
    economyTip: 'يُنصح بتفعيل الوضع الاقتصادي (نماذج 3B) لأن ذاكرة RAM/VRAM محدودة على هذا الجهاز.',
    readinessHeading: 'تفاصيل الفحص والجاهزية (20 مرحلة)',
    unsignedNotice: 'توقيع التطبيق (UNSIGNED): هذه النسخة غير موقّعة بشهادة Windows Authenticode وقد يظهر تنبيه SmartScreen عند التشغيل الأول.',
    signingLabel: 'التوقيع',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
  },
  en: {
    dir: 'ltr',
    subtitle: 'Local Unreal Engine 5 game studio powered by local AI and CC0 assets.',
    economyLabel: 'Economy Mode (3B models for 8–12GB RAM)',
    installBtn: 'Download & Set Up',
    scanningTitle: 'Downloading & setting up local studio tools and starter CC0 vault...',
    readyTitle: 'All mandatory components verified. Entering studio...',
    verifiedCount: (done) => `${done} of 20 setup checks verified.`,
    cancelBtn: 'Cancel',
    cancelledMsg: 'Setup paused safely at your request.',
    retryBtn: 'Retry',
    rescanBtn: 'Re-run Checks',
    winBundleBtn: 'Download Windows Bundle (.zip)',
    continueBtn: 'Continue to Studio',
    trayHint: 'Runs cleanly in the Windows system tray if you close the window during active jobs.',
    detailsToggleShow: 'Show live details',
    detailsToggleHide: 'Hide details',
    epicTitle: 'Unreal Engine 5 requires official Epic Games license sign-in',
    epicDesc: 'UE5 must be installed via your Epic Games Launcher account to honor Epic licensing terms.',
    epicBtn: 'Open Epic Games Launcher',
    epicSite: 'Unreal Engine Website',
    economyTip: 'Economy Mode (3B models) is recommended for available RAM/VRAM on this machine.',
    readinessHeading: 'Workstation Readiness Checks (20 stages)',
    unsignedNotice: 'Code-signing status (UNSIGNED): Local installer without an Authenticode certificate; Windows SmartScreen may prompt once.',
    signingLabel: 'SIGNING',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
  },
  fr: {
    dir: 'ltr',
    subtitle: 'Studio local Unreal Engine 5 propulsé par IA locale et assets CC0.',
    economyLabel: 'Mode Économique (modèles 3B pour 8–12Go RAM)',
    installBtn: 'Télécharger et configurer',
    scanningTitle: 'Téléchargement et configuration des outils locaux et du coffre CC0...',
    readyTitle: 'Composants obligatoires vérifiés. Ouverture du studio...',
    verifiedCount: (done) => `${done} sur 20 vérifications complétées.`,
    cancelBtn: 'Annuler',
    cancelledMsg: 'Configuration arrêtée proprement.',
    retryBtn: 'Réessayer',
    rescanBtn: 'Relancer l’analyse',
    winBundleBtn: 'Télécharger le bundle Windows (.zip)',
    continueBtn: 'Continuer vers le studio',
    trayHint: 'Continue en arrière-plan dans la barre système si vous fermez la fenêtre.',
    detailsToggleShow: 'Afficher les détails',
    detailsToggleHide: 'Masquer les détails',
    epicTitle: 'Unreal Engine 5 requiert votre licence officielle Epic Games',
    epicDesc: 'L’installation d’UE5 s’effectue directement via votre compte Epic Games Launcher officiel.',
    epicBtn: 'Ouvrir Epic Games Launcher',
    epicSite: 'Site Unreal Engine 5',
    economyTip: 'Le mode économique (3B) est recommandé vu la RAM/VRAM disponible.',
    readinessHeading: 'Rapport de préparation (20 étapes)',
    unsignedNotice: 'Signature (UNSIGNED) : cet installateur n’est pas signé par certificat Authenticode.',
    signingLabel: 'SIGNATURE',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
  },
};

export type StudioQualityProfile = 'economy' | 'standard' | 'workstation';

export interface StudioCopy {
  dir: 'rtl' | 'ltr';
  subtitle: string;
  modifySubtitle: (name: string) => string;
  promptLabel: string;
  modifyPromptLabel: string;
  promptPlaceholder: string;
  modifyPlaceholder: string;
  profileLabel: string;
  profiles: Record<StudioQualityProfile, string>;
  createBtn: string;
  applyModifyBtn: string;
  newGameModeBtn: string;
  continueBtn: string;
  shortPromptError: string;
  buildingTitle: string;
  modifyingTitle: string;
  trayNote: string;
  stopBtn: string;
  stoppedNote: string;
  savedGamesHeading: string;
  noSavedGames: string;
  inspectBtn: string;
  hideInspectBtn: string;
  modifyBtn: string;
  openUe5: string;
  downloadZip: string;
  exportWin64: string;
  openFolder: string;
  openVault: string;
  deleteBtn: string;
  confirmDeleteBtn: string;
  cancelDeleteBtn: string;
  resumeBannerTitle: string;
  resumeBtn: string;
  dismissBtn: string;
  statusReady: string;
  statusNeedsAttention: string;
  statusBuilding: string;
  tabPhases: string;
  tabReport: string;
  tabFiles: string;
  tabAi: string;
  tabAssets: string;
  tabLogs: string;
  noLogs: string;
  noAssets: string;
  noReport: string;
  noAiCalls: string;
  noFiles: string;
  selectFilePrompt: string;
  polyHavenCredit: string;
  completedCount: (done: number, total: number) => string;
}

export const STUDIO_UI_COPY: Record<Language, StudioCopy> = {
  ar: {
    dir: 'rtl',
    subtitle: 'ماذا تريد أن تصنع؟',
    modifySubtitle: (name) => `تعديل اللعبة: ${name}`,
    promptLabel: 'وصف اللعبة',
    modifyPromptLabel: 'ما الذي تريد تعديله أو إضافته؟',
    promptPlaceholder: 'اكتب وصف اللعبة التي تريد إنشاءها بالعربية أو الإنجليزية أو الفرنسية...',
    modifyPlaceholder: 'مثال: اجعل السيارة أسرع باللون الأحمر واجعل المضمار ليلياً مع 4 لفات...',
    profileLabel: 'الأداء',
    profiles: {
      economy: 'اقتصادي (8–12GB RAM)',
      standard: 'متوازن (قياسي)',
      workstation: 'متقدم (محطة عمل)',
    },
    createBtn: 'إنشاء اللعبة',
    applyModifyBtn: 'تطبيق التعديل وإعادة البناء',
    newGameModeBtn: 'لعبة جديدة',
    continueBtn: 'متابعة الإنشاء',
    shortPromptError: 'يرجى كتابة وصف أوضح (8 أحرف على الأقل للإنشاء أو 4 للتعديل).',
    buildingTitle: 'جاري إنشاء وبناء مشروع Unreal Engine 5...',
    modifyingTitle: 'جاري حفظ نسخة احتياطية وتطبيق التعديلات...',
    trayNote: 'يستمر التنفيذ في شريط المهام عند إغلاق النافذة.',
    stopBtn: 'إيقاف',
    stoppedNote: 'تم إيقاف العملية بأمان.',
    savedGamesHeading: 'الألعاب المحفوظة والنشطة',
    noSavedGames: 'لم تنشئ أي لعبة بعد. اكتب وصف لعبتك أعلاه للبدء.',
    inspectBtn: 'التفاصيل والتقارير',
    hideInspectBtn: 'إخفاء التفاصيل',
    modifyBtn: 'تعديل',
    openUe5: 'فتح في UE5',
    downloadZip: 'حزمة .zip',
    exportWin64: 'تصدير Win64',
    openFolder: 'فتح المجلد',
    openVault: 'مكتبة الأصول',
    deleteBtn: 'حذف',
    confirmDeleteBtn: 'تأكيد الحذف',
    cancelDeleteBtn: 'تراجع',
    resumeBannerTitle: 'توجد عملية غير مكتملة من جلسة سابقة',
    resumeBtn: 'استكمال العملية',
    dismissBtn: 'تجاهل',
    statusReady: 'جاهز للعب',
    statusNeedsAttention: 'يحتاج فحص / أدوات محلية',
    statusBuilding: 'قيد التنفيذ',
    tabPhases: 'المراحل (10)',
    tabReport: 'تقرير القبول',
    tabFiles: 'الملفات',
    tabAi: 'الذكاء الاصطناعي',
    tabAssets: 'الأصول 3D',
    tabLogs: 'السجل',
    noLogs: 'لا توجد سجلات تنفيذ بعد.',
    noAssets: 'لم تُصدَّر ملفات FBX بعد (تتطلب Blender محلياً).',
    noReport: 'تقرير القبول غير متاح لهذا المشروع.',
    noAiCalls: 'لم تُسجَّل استدعاءات لنماذج الذكاء الاصطناعي المحلية.',
    noFiles: 'لا توجد ملفات متاحة.',
    selectFilePrompt: 'اختر أي ملف لمعاينة الكود وبصمة SHA-256.',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
    completedCount: (done, total) => `${done} / ${total} مراحل`,
  },
  en: {
    dir: 'ltr',
    subtitle: 'What do you want to build?',
    modifySubtitle: (name) => `Modify game: ${name}`,
    promptLabel: 'Game description',
    modifyPromptLabel: 'What would you like to change or add?',
    promptPlaceholder: 'Describe the 3D Unreal Engine 5 game you want to create...',
    modifyPlaceholder: 'Example: make the car faster and red, switch to night city rain, 4 laps...',
    profileLabel: 'Profile',
    profiles: {
      economy: 'Economy (8–12GB RAM)',
      standard: 'Standard',
      workstation: 'Workstation',
    },
    createBtn: 'Create Game',
    applyModifyBtn: 'Apply & Rebuild',
    newGameModeBtn: 'New Game',
    continueBtn: 'Continue',
    shortPromptError: 'Please write a clearer description (at least 8 chars to create, 4 to modify).',
    buildingTitle: 'Building Unreal Engine 5 project...',
    modifyingTitle: 'Creating backup snapshot & updating game...',
    trayNote: 'Active builds continue safely in the system tray if closed.',
    stopBtn: 'Stop',
    stoppedNote: 'Operation stopped safely.',
    savedGamesHeading: 'Saved & Active Games',
    noSavedGames: 'No saved games yet. Describe your game above to start building.',
    inspectBtn: 'Inspect',
    hideInspectBtn: 'Hide Details',
    modifyBtn: 'Modify',
    openUe5: 'Open in UE5',
    downloadZip: '.zip Source',
    exportWin64: 'Export Win64',
    openFolder: 'Open Folder',
    openVault: 'Asset Vault',
    deleteBtn: 'Delete',
    confirmDeleteBtn: 'Confirm Delete',
    cancelDeleteBtn: 'Cancel',
    resumeBannerTitle: 'Incomplete background job detected from previous session',
    resumeBtn: 'Resume Job',
    dismissBtn: 'Dismiss',
    statusReady: 'Ready for Win64',
    statusNeedsAttention: 'Needs local UE5/tools',
    statusBuilding: 'Building',
    tabPhases: 'Phases (10)',
    tabReport: 'Acceptance Report',
    tabFiles: 'Files',
    tabAi: 'AI Calls',
    tabAssets: '3D Assets',
    tabLogs: 'Logs',
    noLogs: 'No execution logs recorded.',
    noAssets: 'No exported FBX files yet (requires local Blender).',
    noReport: 'Acceptance report unavailable for this project.',
    noAiCalls: 'No local AI model calls recorded.',
    noFiles: 'No generated file list available.',
    selectFilePrompt: 'Select any generated file to inspect content and SHA-256.',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
    completedCount: (done, total) => `${done} / ${total} phases`,
  },
  fr: {
    dir: 'ltr',
    subtitle: 'Que voulez-vous créer ?',
    modifySubtitle: (name) => `Modifier le jeu : ${name}`,
    promptLabel: 'Description du jeu',
    modifyPromptLabel: 'Que souhaitez-vous modifier ou ajouter ?',
    promptPlaceholder: 'Décrivez le jeu Unreal Engine 5 que vous voulez générer...',
    modifyPlaceholder: 'Ex : voiture rouge plus rapide, ville de nuit sous la pluie, 4 tours...',
    profileLabel: 'Profil',
    profiles: {
      economy: 'Économique (8–12Go RAM)',
      standard: 'Standard',
      workstation: 'Station de travail',
    },
    createBtn: 'Créer le jeu',
    applyModifyBtn: 'Appliquer et recompiler',
    newGameModeBtn: 'Nouveau jeu',
    continueBtn: 'Continuer',
    shortPromptError: 'Veuillez écrire une description plus claire (8 caractères min, 4 pour modifier).',
    buildingTitle: 'Construction du projet Unreal Engine 5...',
    modifyingTitle: 'Sauvegarde préalable et mise à jour du jeu...',
    trayNote: 'Les tâches actives continuent en arrière-plan dans la barre système.',
    stopBtn: 'Arrêter',
    stoppedNote: 'Opération arrêtée proprement.',
    savedGamesHeading: 'Jeux sauvegardés et actifs',
    noSavedGames: 'Aucun jeu sauvegardé. Décrivez votre jeu ci-dessus pour démarrer.',
    inspectBtn: 'Inspecter',
    hideInspectBtn: 'Masquer',
    modifyBtn: 'Modifier',
    openUe5: 'Ouvrir UE5',
    downloadZip: 'Source .zip',
    exportWin64: 'Exporter Win64',
    openFolder: 'Ouvrir dossier',
    openVault: 'Coffre d’assets',
    deleteBtn: 'Supprimer',
    confirmDeleteBtn: 'Confirmer',
    cancelDeleteBtn: 'Annuler',
    resumeBannerTitle: 'Une tâche interrompue de la session précédente a été détectée',
    resumeBtn: 'Reprendre',
    dismissBtn: 'Ignorer',
    statusReady: 'Prêt pour Win64',
    statusNeedsAttention: 'Outils locaux requis',
    statusBuilding: 'En cours',
    tabPhases: 'Phases (10)',
    tabReport: 'Rapport d’acceptation',
    tabFiles: 'Fichiers',
    tabAi: 'Appels IA',
    tabAssets: 'Assets 3D',
    tabLogs: 'Journaux',
    noLogs: 'Aucun journal enregistré.',
    noAssets: 'Aucun fichier FBX exporté (requiert Blender local).',
    noReport: 'Rapport indisponible pour ce projet.',
    noAiCalls: 'Aucun appel IA local enregistré.',
    noFiles: 'Aucun fichier généré disponible.',
    selectFilePrompt: 'Sélectionnez un fichier pour voir son contenu et SHA-256.',
    polyHavenCredit: 'Powered by Poly Haven (CC0)',
    completedCount: (done, total) => `${done} / ${total} phases`,
  },
};
