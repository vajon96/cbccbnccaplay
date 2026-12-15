export type NoticeDocumentType =
  | "BNCC Official Pad"
  | "General Notice"
  | "Cadet Notice"
  | "Official Order"
  | "Administrative Notice"
  | "Cadet Nominal Roll"
  | "Participant List"
  | "Application Letter"
  | "Permission Letter"
  | "Meeting Notice"
  | "Event Notice"
  | "Training Schedule"
  | "Custom Document";

export type NoticeStatus =
  | "Draft"
  | "Pending Approval"
  | "Published"
  | "Archived";

export type NoticeCategory =
  | "Recruitment"
  | "Parade"
  | "Training"
  | "Orders"
  | "Welfare"
  | "Exam"
  | "Administrative"
  | "Event"
  | "General";

export type PageSizeOption = "A4" | "Legal" | "Letter";
export type PageOrientation = "Portrait" | "Landscape";

export type NoticeFontFamily =
  | "Hind Siliguri"
  | "Noto Sans Bengali"
  | "Plus Jakarta Sans"
  | "Georgia";

export interface TableColumnConfig {
  id: string;
  label: string;
  widthPercent: number;
  align: "left" | "center" | "right";
  isAutoSerial?: boolean;
}

export interface TableCellData {
  id: string;
  text: string;
  align?: "left" | "center" | "right";
  bgColor?: string;
  textColor?: string;
  bold?: boolean;
  colSpan?: number;
  rowSpan?: number;
  hidden?: boolean;
}

export interface NoticeTableBlock {
  id: string;
  title?: string;
  columns: TableColumnConfig[];
  rows: TableCellData[][];
  borderStyle: "solid" | "minimal" | "none";
  borderColor: string;
  headerBgColor: string;
  headerTextColor: string;
  cellPaddingPx: number;
  rowMinHeightPx: number;
  autoSerialBengali: boolean;
  repeatHeaderOnPageBreak: boolean;
}

export interface NoticeSectionTab {
  id: string;
  title: string;
  includeInPdf: boolean;
  order: number;
  bodyHtml: string;
  tables: NoticeTableBlock[];
  pageBreakBefore?: boolean;
  pageBreakAfter?: boolean;
}

export interface NoticeAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  storagePath?: string;
  storageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  uploadedAt: string;
  uploadedBy: string;
}

export interface NoticeDocumentSettings {
  pageSize: PageSizeOption;
  orientation: PageOrientation;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  fontFamily: NoticeFontFamily;
  fontSizePx: number;
  lineHeight: number;
  paragraphSpacingPx: number;
  showHeader: boolean;
  showFooter: boolean;
  showWatermark: boolean;
  watermarkOpacity: number;
  showSignature: boolean;
  showPageNumbers: boolean;
  useBengaliNumerals: boolean;
}

export interface NoticeSettingsConfig {
  id: string;
  organizationLine1: string;
  organizationLine2: string;
  organizationLine3: string;
  organizationLine4: string;
  contactEmailLine: string;
  footerMotto: string;
  collegeLogoUrl: string;
  bnccLogoUrl: string;
  watermarkUrl: string;
  watermarkOpacity: number;
  signatureUrl: string;
  signatoryPrefix: string;
  signatoryName: string;
  signatoryDesignation: string;
  signatoryUnit: string;
  signatoryCollege: string;
  defaultAuthority: string;
  memoPrefixBase: string;
  memoSequences: Record<string, number>;
  updatedAt: string;
  updatedBy: string;
}

export interface StudioNoticeRecord {
  id: string;
  noticeId: string;
  memoNumber: string;
  documentType: NoticeDocumentType;
  category: NoticeCategory;
  title: string;
  titleEnglish?: string;
  shortDescription: string;
  noticeDate: string;
  publishDate: string;
  scheduledPublishAt?: string;
  issuingAuthority: string;
  isImportant?: boolean;
  status: NoticeStatus;
  publicVisibility: boolean;
  currentVersion: number;
  sections: NoticeSectionTab[];
  docSettings: NoticeDocumentSettings;
  padSnapshot?: Partial<NoticeSettingsConfig>;
  pdfUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  pdfFileName?: string;
  pdfSizeBytes?: number;
  attachments: NoticeAttachment[];
  assignedModeratorUid?: string;
  createdByUid: string;
  createdByName: string;
  createdByRole: string;
  updatedByUid?: string;
  updatedByName?: string;
  publishedByUid?: string;
  publishedByName?: string;
  publishedAt?: string;
  archivedAt?: string;
  archivedByName?: string;
  deletedAt?: string;
  deletedByName?: string;
  previousStatusBeforeDelete?: NoticeStatus;
  viewCount?: number;
  downloadCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface NoticeVersionRecord {
  id: string;
  noticeId: string;
  versionNumber: number;
  title: string;
  memoNumber: string;
  status: NoticeStatus;
  changeSummary: string;
  sections: NoticeSectionTab[];
  docSettings: NoticeDocumentSettings;
  pdfUrl?: string;
  pdfStoragePath?: string;
  pdfFileName?: string;
  pdfSizeBytes?: number;
  attachments: NoticeAttachment[];
  savedByUid: string;
  savedByName: string;
  savedAt: string;
}

export interface NoticeTemplateRecord {
  id: string;
  name: string;
  description: string;
  documentType: NoticeDocumentType;
  category: NoticeCategory;
  isBuiltIn: boolean;
  sections: NoticeSectionTab[];
  docSettings: NoticeDocumentSettings;
  createdByUid: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type NoticeStudioSubModule =
  | "studio"
  | "create"
  | "drafts"
  | "published"
  | "archived"
  | "templates"
  | "settings";

export interface NoticeStudioStats {
  totalNotices: number;
  draftCount: number;
  pendingApprovalCount: number;
  publishedCount: number;
  archivedCount: number;
  totalPdfsStored: number;
  totalDownloads: number;
}
