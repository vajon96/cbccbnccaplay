import type {
  CadetAutoFillBundle,
  CertificateDraftData,
  CertificatePurpose,
  CertificateTemplate,
} from "../types/certificate";

export const DEFAULT_COLLEGE_LOGO_PATH =
  "/assets/aistudio/logo-removebg-preview__2__640f8467.png";
export const DEFAULT_BNCC_LOGO_PATH = "/assets/aistudio/Bncc_logo_198eb902.png";

export const CERTIFICATE_PURPOSES: CertificatePurpose[] = [
  "Bangladesh Army Recruitment Process",
  "ISSB / Officer Selection Board",
  "Higher Education / University Admission",
  "Official Institutional Verification",
  "Employment / Character Endorsement",
  "Other Official Purpose",
];

export const CERTIFICATE_RANK_OPTIONS: string[] = [
  "Cadet",
  "Lance Corporal",
  "Corporal",
  "Sergeant",
  "Cadet Under Officer (CUO)",
  "Cadet Senior Under Officer",
  "Cadet Adjutant",
];

export const DEFAULT_ENDORSEMENT_BODY_TEMPLATE = `THIS IS TO CERTIFY THAT [CADET NAME], CADET NO: [CADET NUMBER], IS A BONA FIDE AND ACTIVE MEMBER OF THE BANGLADESH NATIONAL CADET CORPS (BNCC), COX’S BAZAR CITY COLLEGE BNCC PLATOON (ARMY WING).

HE/SHE WAS DULY ENROLLED AS A CADET OF THE [BATCH] BATCH AND HAS ACTIVELY PARTICIPATED IN VARIOUS PLATOON ACTIVITIES WITH SINCERITY, DEDICATION, AND A STRONG SENSE OF COMMITMENT.

THROUGHOUT HIS/HER TENURE IN BNCC, CADET [CADET NAME] HAS DEMONSTRATED COMMENDABLE DISCIPLINE, INTEGRITY, TEAMWORK, LEADERSHIP POTENTIAL, AND A HIGH STANDARD OF PERSONAL RESPONSIBILITY.

HE/SHE HAS ACTIVELY TAKEN PART IN CHARACTER-BUILDING, LEADERSHIP-ORIENTED, AND NATIONAL CONSCIOUSNESS-ENHANCING PROGRAMS CONDUCTED UNDER THE BNCC FRAMEWORK, WHICH HAVE CONTRIBUTED POSITIVELY TO HIS/HER PERSONAL DEVELOPMENT AND CIVIC RESPONSIBILITY.

HIS/HER CONDUCT, MORAL CHARACTER, AND OVERALL PERFORMANCE HAVE BEEN EVALUATED AND FOUND TO BE SATISFACTORY.

HE/SHE IS KNOWN TO BE POLITE, DISCIPLINED, COOPERATIVE, AND MOTIVATED — REFLECTING THE CORE VALUES, PRINCIPLES, AND ETHOS UPHELD BY THE BNCC.

THIS CERTIFICATE IS ISSUED UPON HIS/HER REQUEST FOR SUBMISSION TO THE BANGLADESH ARMY RECRUITMENT PROCESS AND FOR OTHER RELEVANT OFFICIAL PURPOSES.

WE WISH HIM/HER EVERY SUCCESS IN HIS/HER FUTURE ENDEAVORS.`;

export const DEFAULT_CERTIFICATE_TEMPLATE: CertificateTemplate = {
  id: "default_endorsement",
  name: "Official Certificate of Endorsement",
  certificateType: "Certificate of Endorsement",
  enabledCertificateTypes: [
    "Certificate of Endorsement",
    "Character & Conduct Endorsement",
    "Active Service & Enrollment Endorsement",
  ],
  headerMainHeading: "BANGLADESH NATIONAL CADET CORPS",
  headerInstitutionName: "Cox’s Bazar City College BNCC Platoon (Army Wing)",
  headerUnitInfo: "15th BNCC Battalion | Karnaphuli Regiment",
  certificateTitle: "CERTIFICATE OF ENDORSEMENT",
  bodyTemplate: DEFAULT_ENDORSEMENT_BODY_TEMPLATE,
  authorizedPersonName: "Ujjal Kanti Dev",
  authorizedPersonDesignation: "PLATOON COMMANDER",
  authorizedOrganizationLine1: "COX’S BAZAR CITY COLLEGE BNCC",
  authorizedOrganizationLine2: "PLATOON (ARMY WING)",
  authorizedSignatureUrl: "",
  officialSealText: "OFFICIAL SEAL • CBCC BNCC PLATOON",
  showOfficialSeal: false,
  collegeLogoUrl: DEFAULT_COLLEGE_LOGO_PATH,
  bnccLogoUrl: DEFAULT_BNCC_LOGO_PATH,
  outerBorderColor: "#1D4ED8",
  innerBorderColor: "#111827",
  headerDividerColor: "#15803D",
  titleUnderlineColor: "#1D4ED8",
  bodyFontSizePx: 13.5,
  titleFontSizePx: 26,
  showQrCode: true,
  showSerialNumber: true,
  updatedAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "System Default",
};

export function formatSignatoryHeading(name: string): string {
  const trimmed = String(name || "").trim();
  if (!trimmed) return "P.U.O. [AUTHORIZED PERSON NAME]";
  if (/^p\.?\s*u\.?\s*o\.?[\s.]+/i.test(trimmed)) {
    const cleanName = trimmed.replace(/^p\.?\s*u\.?\s*o\.?[\s.]+/i, "").trim();
    return `P.U.O. ${cleanName}`;
  }
  return `P.U.O. ${trimmed}`;
}

export function renderCertificateBodyTemplate(
  templateText: string,
  fields: Partial<CertificateDraftData>
): string {
  const safeName = (fields.cadetNameEnglish || "[CADET NAME]").trim().toUpperCase();
  const safeNo = (fields.cadetNumber || "[CADET NUMBER]").trim().toUpperCase();
  const safeBatch = (fields.batch || "[BATCH]").trim().toUpperCase();
  const safeRank = (fields.cadetRank || "CADET").trim().toUpperCase();
  const safePlatoon = (fields.platoon || "COX’S BAZAR CITY COLLEGE BNCC PLATOON").trim().toUpperCase();
  const safeWing = (fields.wing || "ARMY WING").trim().toUpperCase();
  const safeBattalion = (fields.battalion || "15TH BNCC BATTALION").trim().toUpperCase();
  const safeRegiment = (fields.regiment || "KARNAPHULI REGIMENT").trim().toUpperCase();
  const safeCompany = (fields.company || "E COMPANY").trim().toUpperCase();
  const safeInstitution = (fields.institution || "COX’S BAZAR CITY COLLEGE").trim().toUpperCase();
  const safePurpose = (
    fields.certificatePurpose ||
    "BANGLADESH ARMY RECRUITMENT PROCESS AND OTHER RELEVANT OFFICIAL PURPOSES"
  )
    .trim()
    .toUpperCase();

  return String(templateText || DEFAULT_ENDORSEMENT_BODY_TEMPLATE)
    .replace(/\[CADET NAME\]/gi, safeName)
    .replace(/\[CADET NUMBER\]/gi, safeNo)
    .replace(/\[BATCH\]/gi, safeBatch)
    .replace(/\[CADET RANK\]/gi, safeRank)
    .replace(/\[PLATOON\]/gi, safePlatoon)
    .replace(/\[WING\]/gi, safeWing)
    .replace(/\[BATTALION\]/gi, safeBattalion)
    .replace(/\[REGIMENT\]/gi, safeRegiment)
    .replace(/\[COMPANY\]/gi, safeCompany)
    .replace(/\[INSTITUTION\]/gi, safeInstitution)
    .replace(/\[PURPOSE\]/gi, safePurpose);
}

export function buildDefaultCertificateDraft(
  bundle: CadetAutoFillBundle,
  template: CertificateTemplate = DEFAULT_CERTIFICATE_TEMPLATE,
  overrides?: {
    certificateType?: string;
    purpose?: string;
    additionalNotes?: string;
    issueDate?: string;
    serialNumber?: string;
    qrMode?: "auto" | "custom";
    customQrUrl?: string;
  }
): CertificateDraftData {
  const todayIso = new Date().toISOString().slice(0, 10);
  const purpose = overrides?.purpose || CERTIFICATE_PURPOSES[0];
  const certType = overrides?.certificateType || template.certificateType || "Certificate of Endorsement";

  const baseFields: Partial<CertificateDraftData> = {
    cadetNameEnglish: bundle.cadetNameEnglish,
    cadetNameBangla: bundle.cadetNameBangla,
    cadetNumber: bundle.cadetNumber,
    cadetRank: bundle.currentRank || "Cadet",
    batch: bundle.batch || "",
    platoon: bundle.platoon || "Cox’s Bazar City College BNCC Platoon (Army Wing)",
    wing: bundle.wing || "Army",
    battalion: bundle.battalion || "15th BNCC Battalion",
    regiment: bundle.regiment || "Karnaphuli Regiment",
    company: bundle.company || "E Company",
    institution: bundle.institution || "Cox’s Bazar City College",
    certificatePurpose: purpose,
  };

  return {
    cadetNameEnglish: bundle.cadetNameEnglish || "",
    cadetNameBangla: bundle.cadetNameBangla || "",
    cadetNumber: bundle.cadetNumber || "",
    cadetRank: bundle.currentRank || "Cadet",
    batch: bundle.batch || "",
    platoon: bundle.platoon || "Cox’s Bazar City College BNCC Platoon (Army Wing)",
    wing: bundle.wing || "Army",
    battalion: bundle.battalion || "15th BNCC Battalion",
    regiment: bundle.regiment || "Karnaphuli Regiment",
    company: bundle.company || "E Company",
    institution: bundle.institution || "Cox’s Bazar City College",
    cadetPhotoUrl: bundle.cadetPhotoUrl || "",
    certificateType: certType,
    certificatePurpose: purpose,
    certificateBody: renderCertificateBodyTemplate(template.bodyTemplate, baseFields),
    authorizedPersonName: template.authorizedPersonName || DEFAULT_CERTIFICATE_TEMPLATE.authorizedPersonName,
    authorizedPersonDesignation:
      template.authorizedPersonDesignation || DEFAULT_CERTIFICATE_TEMPLATE.authorizedPersonDesignation,
    authorizedOrganizationLine1:
      template.authorizedOrganizationLine1 || DEFAULT_CERTIFICATE_TEMPLATE.authorizedOrganizationLine1,
    authorizedOrganizationLine2:
      template.authorizedOrganizationLine2 || DEFAULT_CERTIFICATE_TEMPLATE.authorizedOrganizationLine2,
    authorizedSignatureUrl: template.authorizedSignatureUrl || "",
    officialSealText: template.officialSealText || DEFAULT_CERTIFICATE_TEMPLATE.officialSealText,
    showOfficialSeal: template.showOfficialSeal ?? true,
    issueDate: overrides?.issueDate || todayIso,
    serialNumber: overrides?.serialNumber || "PENDING APPROVAL",
    additionalNotes: overrides?.additionalNotes || "",
    collegeLogoUrl: template.collegeLogoUrl || DEFAULT_COLLEGE_LOGO_PATH,
    bnccLogoUrl: template.bnccLogoUrl || DEFAULT_BNCC_LOGO_PATH,
    headerMainHeading: template.headerMainHeading || DEFAULT_CERTIFICATE_TEMPLATE.headerMainHeading,
    headerInstitutionName:
      template.headerInstitutionName || DEFAULT_CERTIFICATE_TEMPLATE.headerInstitutionName,
    headerUnitInfo: template.headerUnitInfo || DEFAULT_CERTIFICATE_TEMPLATE.headerUnitInfo,
    certificateTitle: template.certificateTitle || DEFAULT_CERTIFICATE_TEMPLATE.certificateTitle,
    qrMode: overrides?.qrMode === "custom" ? "custom" : "auto",
    customQrUrl: overrides?.customQrUrl || "",
  };
}

export function isValidCustomQrUrl(rawUrl: string): { valid: boolean; normalizedUrl: string; error?: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: "", error: "Custom QR URL is required when Custom URL mode is enabled." };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { valid: false, normalizedUrl: "", error: "URL must use https:// or http:// protocol." };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, normalizedUrl: "", error: "Please enter a valid URL starting with https:// or http://." };
  }
}

export function resolveCertificateQrUrl(params: {
  draft?: Partial<CertificateDraftData> | null;
  certificateId?: string;
  origin?: string;
}): string {
  const origin =
    params.origin ||
    (typeof window !== "undefined" ? window.location.origin : "https://cbcc-bncc-platoon.app");
  const mode = params.draft?.qrMode === "custom" ? "custom" : "auto";
  if (mode === "custom") {
    const check = isValidCustomQrUrl(params.draft?.customQrUrl || "");
    if (check.valid) return check.normalizedUrl;
  }
  const certId = String(params.certificateId || "PREVIEW").trim() || "PREVIEW";
  return `${origin.replace(/\/$/, "")}/verify-certificate/${encodeURIComponent(certId)}`;
}

export function computeMissingCertificateFields(draft: Partial<CertificateDraftData>): string[] {
  const missing: string[] = [];
  if (!String(draft.cadetNameEnglish || "").trim()) missing.push("Cadet Name (English)");
  if (!String(draft.cadetNumber || "").trim()) missing.push("Cadet Number");
  if (!String(draft.cadetRank || "").trim()) missing.push("Cadet Rank");
  if (!String(draft.batch || "").trim()) missing.push("Enrollment Batch");
  if (!String(draft.cadetPhotoUrl || "").trim()) missing.push("Profile Photograph");
  if (!String(draft.battalion || "").trim()) missing.push("BNCC Battalion");
  if (!String(draft.regiment || "").trim()) missing.push("Regiment");
  if (!String(draft.institution || "").trim()) missing.push("Institution");
  return missing;
}
