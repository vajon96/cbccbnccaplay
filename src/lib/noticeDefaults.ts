import {
  DEFAULT_BNCC_LOGO_PATH,
  DEFAULT_COLLEGE_LOGO_PATH,
} from "./certificateTemplates";
import { formatPadDate } from "./bengaliNumbers";
import type {
  NoticeCategory,
  NoticeDocumentSettings,
  NoticeDocumentType,
  NoticeSectionTab,
  NoticeSettingsConfig,
  NoticeTableBlock,
  NoticeTemplateRecord,
} from "../types/noticeStudio";

export const DOCUMENT_TYPE_CONFIGS: Array<{
  type: NoticeDocumentType;
  code: string;
  defaultCategory: NoticeCategory;
  labelBn: string;
  description: string;
}> = [
  {
    type: "BNCC Official Pad",
    code: "PAD",
    defaultCategory: "General",
    labelBn: "বিএনসিসি অফিসিয়াল প্যাড",
    description: "Classic Cox's Bazar City College BNCC Mixed Platoon Official Pad",
  },
  {
    type: "General Notice",
    code: "NTC",
    defaultCategory: "General",
    labelBn: "সাধারণ বিজ্ঞপ্তি",
    description: "General institutional notice for cadets and college students",
  },
  {
    type: "Cadet Notice",
    code: "CDT",
    defaultCategory: "Parade",
    labelBn: "ক্যাডেট বিজ্ঞপ্তি",
    description: "Notice directed specifically to enrolled Army Wing cadets",
  },
  {
    type: "Official Order",
    code: "ORD",
    defaultCategory: "Orders",
    labelBn: "দাপ্তরিক আদেশ",
    description: "Binding platoon command directive, duty roster, or order",
  },
  {
    type: "Administrative Notice",
    code: "ADM",
    defaultCategory: "Administrative",
    labelBn: "প্রশাসনিক বিজ্ঞপ্তি",
    description: "Administrative instructions, reporting, or documentation notice",
  },
  {
    type: "Cadet Nominal Roll",
    code: "NML",
    defaultCategory: "Parade",
    labelBn: "ক্যাডেট নমিনাল রোল",
    description: "Structured Excel-grade nominal roll table with rank & cadet numbers",
  },
  {
    type: "Participant List",
    code: "PRT",
    defaultCategory: "Event",
    labelBn: "অংশগ্রহণকারী তালিকা",
    description: "Multi-column participant roster for camps, rallies, and duties",
  },
  {
    type: "Application Letter",
    code: "APL",
    defaultCategory: "Administrative",
    labelBn: "আবেদন পত্র",
    description: "Official institutional application letter on BNCC letterhead",
  },
  {
    type: "Permission Letter",
    code: "PRM",
    defaultCategory: "Administrative",
    labelBn: "অনুমতি পত্র",
    description: "Formal permission request or authorization clearance letter",
  },
  {
    type: "Meeting Notice",
    code: "MTG",
    defaultCategory: "Administrative",
    labelBn: "সভা বিজ্ঞপ্তি",
    description: "Notice & agenda table for platoon or command staff meeting",
  },
  {
    type: "Event Notice",
    code: "EVT",
    defaultCategory: "Event",
    labelBn: "অনুষ্ঠান বিজ্ঞপ্তি",
    description: "National day, raising day, or civic ceremony schedule notice",
  },
  {
    type: "Training Schedule",
    code: "TRN",
    defaultCategory: "Training",
    labelBn: "প্রশিক্ষণ সূচি",
    description: "Weekly parade, drill, weapon training, and camp timetable",
  },
  {
    type: "Custom Document",
    code: "DOC",
    defaultCategory: "General",
    labelBn: "কাস্টম ডকুমেন্ট",
    description: "Blank multi-tab document with customizable layout and tables",
  },
];

export const NOTICE_CATEGORIES: NoticeCategory[] = [
  "Recruitment",
  "Parade",
  "Training",
  "Orders",
  "Welfare",
  "Exam",
  "Administrative",
  "Event",
  "General",
];

export const DEFAULT_NOTICE_DOC_SETTINGS: NoticeDocumentSettings = {
  pageSize: "A4",
  orientation: "Portrait",
  marginTopMm: 14,
  marginBottomMm: 14,
  marginLeftMm: 15,
  marginRightMm: 15,
  fontFamily: "Hind Siliguri",
  fontSizePx: 14,
  lineHeight: 1.65,
  paragraphSpacingPx: 8,
  showHeader: true,
  showFooter: true,
  showWatermark: true,
  watermarkOpacity: 0.07,
  showSignature: true,
  showPageNumbers: true,
  useBengaliNumerals: true,
};

export const DEFAULT_NOTICE_SETTINGS: NoticeSettingsConfig = {
  id: "default",
  organizationLine1: "বাংলাদেশ ন্যাশনাল ক্যাডেট কোর",
  organizationLine2: "কক্সবাজার সিটি কলেজ",
  organizationLine3: "মিশ্র প্লাটুন (সেনা শাখা)",
  organizationLine4: "কক্সবাজার সদর",
  contactEmailLine: "ইমেইল: coxcitycollege@gmail.com, cccbncc@gmail.com",
  footerMotto:
    "জ্ঞান, শৃঙ্খলা, স্বেচ্ছাসেবা · কক্সবাজার সিটি কলেজ বিএনসিসি প্লাটুন (১৫ বিএনসিসি ব্যাটালিয়ন, কর্ণফুলী রেজিমেন্ট)",
  collegeLogoUrl: DEFAULT_COLLEGE_LOGO_PATH,
  bnccLogoUrl: DEFAULT_BNCC_LOGO_PATH,
  watermarkUrl: DEFAULT_BNCC_LOGO_PATH,
  watermarkOpacity: 0.07,
  signatureUrl: "",
  signatoryPrefix: "পিইউও",
  signatoryName: "উজ্জ্বল কান্তি দেব",
  signatoryDesignation: "প্লাটুন কমান্ডার",
  signatoryUnit: "বিএনসিসি (সেনা শাখা)",
  signatoryCollege: "কক্সবাজার সিটি কলেজ প্লাটুন",
  defaultAuthority: "পিইউও উজ্জ্বল কান্তি দেব, প্লাটুন কমান্ডার",
  memoPrefixBase: "CBCC/BNCC",
  memoSequences: {},
  updatedAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "System Default",
};

export function getDocumentTypeCode(docType: NoticeDocumentType): string {
  return DOCUMENT_TYPE_CONFIGS.find((d) => d.type === docType)?.code || "DOC";
}

export function getDocumentTypeDefaultCategory(docType: NoticeDocumentType): NoticeCategory {
  return DOCUMENT_TYPE_CONFIGS.find((d) => d.type === docType)?.defaultCategory || "General";
}

export function createStarterTable(docType: NoticeDocumentType): NoticeTableBlock | null {
  if (docType === "Cadet Nominal Roll") {
    return {
      id: `tbl_${Date.now()}`,
      title: "ক্যাডেট নমিনাল রোল তালিকা",
      columns: [
        { id: "c1", label: "ক্রমিক", widthPercent: 10, align: "center", isAutoSerial: true },
        { id: "c2", label: "ক্যাডেট নম্বর", widthPercent: 20, align: "center" },
        { id: "c3", label: "পদবি", widthPercent: 16, align: "center" },
        { id: "c4", label: "পূর্ণ নাম", widthPercent: 30, align: "left" },
        { id: "c5", label: "ব্যাচ / শ্রেণি", widthPercent: 12, align: "center" },
        { id: "c6", label: "মন্তব্য", widthPercent: 12, align: "center" },
      ],
      rows: [
        [
          { id: "r1c1", text: "০১", align: "center" },
          { id: "r1c2", text: "BNCC-2025-001", align: "center" },
          { id: "r1c3", text: "সার্জেন্ট", align: "center" },
          { id: "r1c4", text: "উদাহরণ ক্যাডেট নাম", align: "left" },
          { id: "r1c5", text: "২০২৫", align: "center" },
          { id: "r1c6", text: "সক্রিয়", align: "center" },
        ],
        [
          { id: "r2c1", text: "০২", align: "center" },
          { id: "r2c2", text: "BNCC-2025-002", align: "center" },
          { id: "r2c3", text: "কর্পোরাল", align: "center" },
          { id: "r2c4", text: "দ্বিতীয় ক্যাডেট নাম", align: "left" },
          { id: "r2c5", text: "২০২৫", align: "center" },
          { id: "r2c6", text: "সক্রিয়", align: "center" },
        ],
      ],
      borderStyle: "solid",
      borderColor: "#1e293b",
      headerBgColor: "#002147",
      headerTextColor: "#ffffff",
      cellPaddingPx: 6,
      rowMinHeightPx: 28,
      autoSerialBengali: true,
      repeatHeaderOnPageBreak: true,
    };
  }

  if (docType === "Participant List") {
    return {
      id: `tbl_${Date.now()}`,
      title: "অংশগ্রহণকারী ক্যাডেট তালিকা",
      columns: [
        { id: "c1", label: "ক্রমিক", widthPercent: 10, align: "center", isAutoSerial: true },
        { id: "c2", label: "নাম", widthPercent: 32, align: "left" },
        { id: "c3", label: "ক্যাডেট নং", widthPercent: 22, align: "center" },
        { id: "c4", label: "মোবাইল", widthPercent: 20, align: "center" },
        { id: "c5", label: "স্বাক্ষর", widthPercent: 16, align: "center" },
      ],
      rows: [
        [
          { id: "r1c1", text: "০১", align: "center" },
          { id: "r1c2", text: "ক্যাডেট নাম", align: "left" },
          { id: "r1c3", text: "—", align: "center" },
          { id: "r1c4", text: "—", align: "center" },
          { id: "r1c5", text: "", align: "center" },
        ],
      ],
      borderStyle: "solid",
      borderColor: "#1e293b",
      headerBgColor: "#002147",
      headerTextColor: "#ffffff",
      cellPaddingPx: 6,
      rowMinHeightPx: 28,
      autoSerialBengali: true,
      repeatHeaderOnPageBreak: true,
    };
  }

  if (docType === "Training Schedule") {
    return {
      id: `tbl_${Date.now()}`,
      title: "প্রশিক্ষণ ও প্যারেড সময়সূচি",
      columns: [
        { id: "c1", label: "ক্রমিক", widthPercent: 10, align: "center", isAutoSerial: true },
        { id: "c2", label: "তারিখ ও বার", widthPercent: 22, align: "center" },
        { id: "c3", label: "সময়", widthPercent: 18, align: "center" },
        { id: "c4", label: "প্রশিক্ষণের বিষয়", widthPercent: 32, align: "left" },
        { id: "c5", label: "স্থান / নির্দেশক", widthPercent: 18, align: "left" },
      ],
      rows: [
        [
          { id: "r1c1", text: "০১", align: "center" },
          { id: "r1c2", text: "শনিবার", align: "center" },
          { id: "r1c3", text: "০৮:৩০ - ১১:০০", align: "center" },
          { id: "r1c4", text: "সাপ্তাহিক ড্রিল, স্কোয়াড প্যারেড ও শৃঙ্খলা প্রশিক্ষণ", align: "left" },
          { id: "r1c5", text: "কলেজ মাঠ", align: "left" },
        ],
      ],
      borderStyle: "solid",
      borderColor: "#1e293b",
      headerBgColor: "#002147",
      headerTextColor: "#ffffff",
      cellPaddingPx: 6,
      rowMinHeightPx: 28,
      autoSerialBengali: true,
      repeatHeaderOnPageBreak: true,
    };
  }

  if (docType === "Meeting Notice") {
    return {
      id: `tbl_${Date.now()}`,
      title: "সভার আলোচ্যসূচি",
      columns: [
        { id: "c1", label: "ক্রমিক", widthPercent: 12, align: "center", isAutoSerial: true },
        { id: "c2", label: "আলোচ্য বিষয়", widthPercent: 58, align: "left" },
        { id: "c3", label: "দায়িত্বপ্রাপ্ত", widthPercent: 30, align: "center" },
      ],
      rows: [
        [
          { id: "r1c1", text: "০১", align: "center" },
          { id: "r1c2", text: "প্লাটুনের আগামী প্যারেড ও প্রশিক্ষণ কার্যক্রম পর্যালোচনা", align: "left" },
          { id: "r1c3", text: "সিনিয়র ক্যাডেটবৃন্দ", align: "center" },
        ],
      ],
      borderStyle: "solid",
      borderColor: "#1e293b",
      headerBgColor: "#002147",
      headerTextColor: "#ffffff",
      cellPaddingPx: 6,
      rowMinHeightPx: 28,
      autoSerialBengali: true,
      repeatHeaderOnPageBreak: true,
    };
  }

  return null;
}

export function buildStarterSections(docType: NoticeDocumentType): NoticeSectionTab[] {
  const starterTable = createStarterTable(docType);
  const todayBn = formatPadDate(new Date(), true);

  const bodyByType: Record<NoticeDocumentType, { title: string; html: string }> = {
    "BNCC Official Pad": {
      title: "অফিসিয়াল বিজ্ঞপ্তি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>বিজ্ঞপ্তি</u></h2><p>এতদ্বারা কক্সবাজার সিটি কলেজ বিএনসিসি মিশ্র প্লাটুন (সেনা শাখা)-এর সকল ক্যাডেটদের অবগতির জন্য জানানো যাচ্ছে যে, প্লাটুনের নিয়মিত প্রশিক্ষণ ও প্রশাসনিক কার্যক্রম যথারীতি অনুষ্ঠিত হবে।</p><p>সংশ্লিষ্ট সকলকে নির্ধারিত ইউনিফর্মে যথাসময়ে উপস্থিত থাকার জন্য নির্দেশক্রমে অনুরোধ করা হলো।</p>`,
    },
    "General Notice": {
      title: "সাধারণ বিজ্ঞপ্তি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>সাধারণ বিজ্ঞপ্তি</u></h2><p>সংশ্লিষ্ট সকলের অবগতির জন্য জানানো যাচ্ছে যে, অত্র কলেজের বিএনসিসি প্লাটুনের দাপ্তরিক নির্দেশনা অনুযায়ী পরবর্তী কার্যক্রম আগামী নির্ধারিত তারিখে অনুষ্ঠিত হবে।</p>`,
    },
    "Cadet Notice": {
      title: "ক্যাডেট নির্দেশনা",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>ক্যাডেট বিজ্ঞপ্তি</u></h2><p>কক্সবাজার সিটি কলেজ বিএনসিসি প্লাটুনের সকল সক্রিয় ক্যাডেটকে নির্ধারিত সময়ে সম্পূর্ণ ড্রিল ইউনিফর্ম, ব্যাজ ও ক্যাডেট আইডি কার্ডসহ কলেজ প্রাঙ্গণে উপস্থিত থাকার নির্দেশ প্রদান করা হলো।</p>`,
    },
    "Official Order": {
      title: "দাপ্তরিক আদেশ",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>দাপ্তরিক আদেশ</u></h2><p>প্রশাসনিক ও প্লাটুন কমান্ডের সিদ্ধান্ত অনুযায়ী নিম্নবর্ণিত আদেশ অবিলম্বে কার্যকর করা হলো:</p><ol><li>দায়িত্বপ্রাপ্ত ক্যাডেটগণ নির্ধারিত সময়ের ৩০ মিনিট পূর্বে রিপোর্ট করবেন।</li><li>শৃঙ্খলা ও ইউনিফর্ম বিধি কঠোরভাবে অনুসরণ করতে হবে।</li></ol>`,
    },
    "Administrative Notice": {
      title: "প্রশাসনিক বিজ্ঞপ্তি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>প্রশাসনিক বিজ্ঞপ্তি</u></h2><p>কলেজ প্রশাসন ও ১৫ বিএনসিসি ব্যাটালিয়নের নির্দেশনা মোতাবেক প্লাটুনের নথিপত্র ও ক্যাডেট নিবন্ধন হালনাগাদ করার জন্য সংশ্লিষ্ট সকলকে অবহিত করা যাচ্ছে।</p>`,
    },
    "Cadet Nominal Roll": {
      title: "নমিনাল রোল",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>ক্যাডেট নমিনাল রোল</u></h2><p>কক্সবাজার সিটি কলেজ বিএনসিসি মিশ্র প্লাটুন (সেনা শাখা)-এর অনুমোদিত ক্যাডেটদের নমিনাল রোল নিম্নে উপস্থাপন করা হলো:</p>`,
    },
    "Participant List": {
      title: "অংশগ্রহণকারী তালিকা",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>অংশগ্রহণকারী ক্যাডেট তালিকা</u></h2><p>আসন্ন প্রশিক্ষণ ও কার্যক্রমে অংশগ্রহণের জন্য মনোনীত ক্যাডেটবৃন্দের তালিকা নিম্নে প্রদত্ত হলো:</p>`,
    },
    "Application Letter": {
      title: "আবেদন পত্র",
      html: `<p>বরাবর,<br><strong>অধ্যক্ষ / ভারপ্রাপ্ত কর্মকর্তা</strong><br>কক্সবাজার সিটি কলেজ, কক্সবাজার।</p><p><strong>বিষয়: বিএনসিসি প্লাটুনের কার্যক্রম পরিচালনার অনুমতির জন্য আবেদন।</strong></p><p>মহোদয়,<br>যথাবিহীত সম্মানপূর্বক নিবেদন এই যে, কক্সবাজার সিটি কলেজ বিএনসিসি মিশ্র প্লাটুনের নিয়মিত প্রশিক্ষণ ও ক্যাম্প সংক্রান্ত প্রস্তুতির জন্য প্রয়োজনীয় সহযোগিতা ও অনুমতি কামনা করছি।</p><p>অতএব, মহোদয়ের নিকট আকুল আবেদন এই যে, উক্ত বিষয়ে সদয় অনুমতি প্রদান করে বাধিত করবেন।</p>`,
    },
    "Permission Letter": {
      title: "অনুমতি পত্র",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>অনুমতি ও অনাপত্তি পত্র</u></h2><p>এতদ্বারা প্রত্যয়ন ও অনুমতি প্রদান করা যাচ্ছে যে, কক্সবাজার সিটি কলেজ বিএনসিসি মিশ্র প্লাটুনের ক্যাডেটবৃন্দ নির্ধারিত ক্যাম্প/প্যারেড/অনুষ্ঠানে অংশগ্রহণের জন্য অনুমোদিত।</p><p>তারিখ: ${todayBn}</p>`,
    },
    "Meeting Notice": {
      title: "সভার বিজ্ঞপ্তি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>জরুরি সভা বিজ্ঞপ্তি</u></h2><p>আগামী নির্ধারিত তারিখে প্লাটুন কমান্ডারের সভাপতিত্বে এক সমন্বয় সভা অনুষ্ঠিত হবে। সংশ্লিষ্ট সকল ইনচার্জ ও সিনিয়র ক্যাডেটকে উপস্থিত থাকতে অনুরোধ করা হলো।</p>`,
    },
    "Event Notice": {
      title: "অনুষ্ঠান বিজ্ঞপ্তি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>অনুষ্ঠান সংক্রান্ত বিজ্ঞপ্তি</u></h2><p>জাতীয় ও প্রাতিষ্ঠানিক কর্মসূচি যথাযোগ্য মর্যাদায় পালনের লক্ষ্যে বিএনসিসি প্লাটুনের বিশেষ প্যারেড ও স্বেচ্ছাসেবা টিম গঠন করা হয়েছে।</p>`,
    },
    "Training Schedule": {
      title: "প্রশিক্ষণ সূচি",
      html: `<h2 style="text-align: center; font-weight: 700;"><u>প্রশিক্ষণ সময়সূচি</u></h2><p>১৫ বিএনসিসি ব্যাটালিয়ন ও প্লাটুন কমান্ডের নির্দেশনা অনুযায়ী পরবর্তী প্রশিক্ষণ ও সাপ্তাহিক প্যারেড সূচি প্রকাশ করা হলো:</p>`,
    },
    "Custom Document": {
      title: "নতুন ডকুমেন্ট",
      html: `<p>এখানে আপনার ডকুমেন্টের মূল বিষয়বস্তু লিখুন বা বাম প্যানেল থেকে টেমপ্লেট নির্বাচন করুন।</p>`,
    },
  };

  const selected = bodyByType[docType] || bodyByType["BNCC Official Pad"];
  return [
    {
      id: `sec_${Date.now()}_1`,
      title: selected.title,
      includeInPdf: true,
      order: 0,
      bodyHtml: selected.html,
      tables: starterTable ? [starterTable] : [],
      pageBreakBefore: false,
      pageBreakAfter: false,
    },
  ];
}

export const BUILT_IN_NOTICE_TEMPLATES: NoticeTemplateRecord[] = DOCUMENT_TYPE_CONFIGS.map(
  (cfg, idx) => ({
    id: `builtin_${cfg.code.toLowerCase()}`,
    name: `${cfg.type} (${cfg.labelBn})`,
    description: cfg.description,
    documentType: cfg.type,
    category: cfg.defaultCategory,
    isBuiltIn: true,
    sections: buildStarterSections(cfg.type),
    docSettings: { ...DEFAULT_NOTICE_DOC_SETTINGS },
    createdByUid: "system",
    createdByName: "System Built-in",
    createdAt: `2026-01-01T00:00:0${idx % 9}.000Z`,
    updatedAt: "2026-01-01T00:00:00.000Z",
  })
);
