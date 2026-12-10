import type {
  CentralCadetRecord,
  CadetProfileLink,
  CadetPhotoHistoryEntry,
  CadetNumberHistoryEntry,
  PhotoApprovalStatus,
} from "./centralCadet";

export type CadetLifecycleStatus =
  | "Standard User"
  | "Applicant"
  | "Pending Cadet Verification"
  | "Active Cadet"
  | "Ex-Cadet"
  | "Suspended"
  | "Inactive";

export type BnccWing = "Army" | "Navy" | "Air";

export type TrainingCategory =
  | "Battalion Training Camp"
  | "Regiment Training Camp"
  | "Central Training Camp"
  | "National Training Camp"
  | "Parade Training"
  | "First Aid and CPR"
  | "Other Verified Training";

export type AttendanceCategory =
  | "Weekly Parade Attendance"
  | "Special Parade Attendance"
  | "Training Attendance"
  | "National Day Participation"
  | "Victory Day Activities"
  | "Independence Day Activities"
  | "Volunteer Activities"
  | "Social Service Activities"
  | "Event Participation";

export type AchievementCategory =
  | "Awards"
  | "Recognitions"
  | "Competition Participation"
  | "Leadership Achievements"
  | "Community Service"
  | "Special Contributions"
  | "Verified Accomplishments";

export type CadetDocumentCategory =
  | "Cadet ID Documents"
  | "Enrollment Documents"
  | "Certificates"
  | "Training Records"
  | "Approval Letters"
  | "Release or Discharge Documents"
  | "Other Institutional Documents";

export type AccountLinkingStatus =
  | "Unlinked"
  | "Under Review"
  | "Linked"
  | "Rejected"
  | "Additional Information Required";

export type RegisteredAccountType = "Cadet" | "Applicant" | "Officer";

export interface UserAccountRecord {
  uid: string;
  permanentUserId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  personalPhotoUrl?: string;
  phone?: string;
  role: string;
  accountType?: RegisteredAccountType | string;
  accountStatus: "Active" | "Suspended";
  isActive?: boolean;
  cadetStatus: CadetLifecycleStatus;
  linkingStatus?: AccountLinkingStatus;
  linkedHistoricalCadetId?: string | null;
  linkedCadetNumber?: string | null;
  linkedBy?: string | null;
  linkedByName?: string | null;
  linkedAt?: string | null;
  linkingRemarks?: string | null;
  additionalInfoResponse?: string | null;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  institution?: string;
  registrationDate?: string;
  cadetProfileId?: string;
  cadetNumber?: string;
  requestedCadetNumber?: string | null;
  officialCadetNumber?: string;
  currentProfileCadetNumber?: string;
  idCardNumber?: string;
  applicantId?: string;
  registrationNumber?: string;
  profileUrl?: string;
  provider?: string;
  emailVerified?: boolean;
  createdAt?: any;
  updatedAt?: any;
  lastLoginAt?: string;
}

export interface UserPersonalProfile {
  uid: string;
  permanentUserId: string;
  fullNameEnglish: string;
  fullNameBangla?: string;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  gender?: string;
  bloodGroup?: string;
  phone?: string;
  email?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  presentAddress?: string;
  permanentAddress?: string;
  institution?: string;
  educationalQualification?: string;
  department?: string;
  academicSession?: string;
  classRoll?: string;
  skills?: {
    leadership?: string;
    communication?: string;
    computer?: string;
    firstAid?: string;
    other?: string[];
  };
  bio?: string;
  photoURL?: string;
  personalPhotoUrl?: string;
  updatedAt?: any;
}

export interface CadetProfileRecord {
  id: string; // matches userId for 1:1 unique active Cadet Profile per User
  userId: string; // immutable permanent User ID
  permanentUserId: string;
  applicantId?: string;
  centralRecordId?: string;
  cadetNumber: string; // active official BNCC Cadet Number (mirrors currentProfileCadetNumber)
  officialCadetNumber?: string; // immutable historical DB Cadet Number (READ ONLY)
  currentProfileCadetNumber?: string;
  previousProfileCadetNumber?: string;
  cadetNumberChangeReason?: string;
  cadetNumberChangedBy?: string;
  cadetNumberChangedAt?: string;
  idCardNumber?: string;
  idCardUpdatedAt?: string;
  idCardUpdatedBy?: string;
  publicVerificationId: string;
  fullNameEnglish: string;
  fullNameBangla?: string;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  gender?: string;
  bloodGroup?: string;
  mobileNumber?: string;
  emailAddress?: string;
  batch?: string;
  servicePeriod?: string;
  presentAddress?: string;
  permanentAddress?: string;
  educationalQualification?: string;
  photoUrl?: string;
  personalPhotoUrl?: string;
  originalPhotoUrl?: string;
  originalPhotoRef?: string;
  importSource?: string;
  importedAt?: string;
  currentPhotoUrl?: string;
  currentPhotoRef?: string;
  photoUploadedAt?: string;
  photoUploadedByUserId?: string;
  photoVersion?: number;
  photoApprovalStatus?: PhotoApprovalStatus;
  publicPhotoApproved: boolean;
  wing: BnccWing | string;
  regiment: string;
  battalion: string;
  company: string;
  institution: string;
  platoon: string;
  joiningDate: string;
  endDate?: string;
  currentRank: string;
  currentAppointment?: string;
  cadetStatus: CadetLifecycleStatus;
  verificationStatus: "Verified" | "Pending" | "Revoked";
  linkingStatus?: AccountLinkingStatus;
  linkedBy?: string;
  linkedByName?: string;
  linkedAt?: string;
  previousUnitInfo?: string;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string;
  statusUpdatedBy?: string;
  statusUpdatedAt?: string;
  revocationReason?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface CadetServiceRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  eventType:
    | "ENROLLMENT"
    | "CADET_NUMBER_ASSIGNED"
    | "DESIGNATED"
    | "RANK_CHANGE"
    | "APPOINTMENT"
    | "TRAINING"
    | "CERTIFICATE"
    | "ACHIEVEMENT"
    | "COMPLETION"
    | "EX_CADET"
    | "STATUS_CHANGE"
    | "ID_CARD_UPDATED"
    | "ACCOUNT_LINKED"
    | "ACCOUNT_UNLINKED"
    | "CADET_NUMBER_REASSIGNED";
  title: string;
  description: string;
  unitInfo?: string;
  effectiveDate: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt?: any;
}

export interface CadetRankHistoryRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  rank: string;
  previousRank?: string;
  appointmentTitle?: string;
  promotionDate: string;
  appointmentStartDate?: string;
  appointmentEndDate?: string;
  approvedByUid: string;
  approvedByName: string;
  approvalNotes?: string;
  createdAt?: any;
}

export interface CadetTrainingRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  category: TrainingCategory | string;
  title: string;
  location?: string;
  startDate: string;
  endDate?: string;
  instructor?: string;
  remarks?: string;
  verificationStatus: "Pending" | "Verified" | "Rejected";
  verifiedBy?: string;
  recordedByUid?: string;
  createdAt?: any;
}

export interface CadetAttendanceRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  eventType: AttendanceCategory | string;
  eventTitle: string;
  date: string;
  status: "Present" | "Absent" | "Excused" | "Late";
  remarks?: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt?: any;
}

export interface CadetCertificateRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  certificateName: string;
  certificateNumber?: string;
  issuingAuthority: string;
  issueDate: string;
  trainingCategory?: TrainingCategory | string;
  fileUrl?: string;
  fileName?: string;
  verificationStatus: "Pending" | "Verified" | "Rejected";
  verifiedBy?: string;
  verifiedAt?: string;
  createdAt?: any;
}

export interface CadetAchievementRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  category: AchievementCategory | string;
  title: string;
  description?: string;
  awardedBy?: string;
  date: string;
  verified: boolean;
  recordedByUid: string;
  recordedByName: string;
  createdAt?: any;
}

export interface CadetDocumentRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  documentType: CadetDocumentCategory | string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  fileUrl: string;
  approvalStatus: "Pending" | "Approved" | "Rejected";
  uploadedByUid: string;
  uploadedByName?: string;
  approvedBy?: string;
  approvedAt?: string;
  createdAt?: any;
}

export interface CadetActivityRecord {
  id: string;
  userId: string;
  cadetProfileId: string;
  activityType: "profile_update_request" | "activity" | "service_event";
  title: string;
  details: string;
  requestedChanges?: Record<string, { oldValue: string; newValue: string }>;
  status: "pending" | "approved" | "rejected" | "logged";
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt?: any;
}

export type ProfileCorrectionRequestStatus =
  | "Pending"
  | "Approved"
  | "Rejected"
  | "Additional Information Required";

export interface ProfileCorrectionDocument {
  fileName: string;
  fileUrl: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface ProfileCorrectionRequest {
  id: string;
  requestId: string;
  userId: string;
  permanentUserId?: string;
  cadetProfileId?: string;
  historicalCadetId?: string;
  cadetNumber: string;
  cadetName: string;
  fieldName: string;
  fieldLabel: string;
  isSensitiveField: boolean;
  oldValue: string;
  requestedValue: string;
  approvedValue?: string;
  reason: string;
  supportingDocuments?: ProfileCorrectionDocument[];
  status: ProfileCorrectionRequestStatus;
  adminRemarks?: string;
  additionalInfoMessage?: string;
  cadetResponseNote?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileAuditLogEntry {
  id: string;
  userId: string;
  historicalCadetId?: string;
  cadetNumber?: string;
  action:
    | "ACCOUNT_LINKED"
    | "ACCOUNT_UNLINKED"
    | "ACCOUNT_REASSIGNED"
    | "CADET_PROFILE_SYNCHRONIZED"
    | "LINKING_STATUS_UPDATED"
    | "CORRECTION_APPROVED"
    | "CORRECTION_EDITED_AND_APPROVED"
    | "CORRECTION_REJECTED"
    | "CORRECTION_INFO_REQUESTED";
  fieldName: string;
  previousValue: string;
  updatedValue: string;
  changedBy: string;
  changedByName: string;
  notes?: string;
  requestId?: string;
  timestamp: string;
}

export interface AdminAuditLogRecord {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetUserId?: string;
  targetCadetNumber?: string;
  details: string;
  beforeState?: Record<string, any>;
  afterState?: Record<string, any>;
  timestamp: string;
}

export interface CadetOrgConfig {
  id: string;
  wings: string[];
  regiments: string[];
  battalions: string[];
  companies: string[];
  institutions: string[];
  platoons: string[];
  ranks: string[];
  appointments: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface PublicCadetVerificationRecord {
  id: string;
  cadetProfileId: string;
  publicVerificationId: string;
  cadetNumber: string;
  officialCadetNumber?: string;
  currentProfileCadetNumber?: string;
  idCardNumber?: string;
  idCardUpdatedAt?: string;
  idCardUpdatedBy?: string;
  fullNameEnglish: string;
  fullNameBangla?: string;
  photoUrl?: string;
  publicPhotoApproved: boolean;
  wing: string;
  regiment: string;
  battalion: string;
  company: string;
  institution: string;
  platoon: string;
  currentRank: string;
  currentAppointment?: string;
  cadetStatus: CadetLifecycleStatus;
  verificationStatus: "Verified" | "Pending" | "Revoked";
  joiningDate?: string;
  endDate?: string;
  updatedAt?: string;
}

export interface DynamicProfileBundle {
  user: UserAccountRecord;
  userProfile: UserPersonalProfile;
  cadetProfile: CadetProfileRecord | null;
  historicalRecord?: CentralCadetRecord | null;
  profileLink?: CadetProfileLink | null;
  photoHistory?: CadetPhotoHistoryEntry[];
  numberHistory?: CadetNumberHistoryEntry[];
  serviceRecords: CadetServiceRecord[];
  rankHistory: CadetRankHistoryRecord[];
  trainingRecords: CadetTrainingRecord[];
  attendance: CadetAttendanceRecord[];
  certificates: CadetCertificateRecord[];
  achievements: CadetAchievementRecord[];
  documents: CadetDocumentRecord[];
  activities: CadetActivityRecord[];
}

export const DEFAULT_CADET_ORG_CONFIG: CadetOrgConfig = {
  id: "global",
  wings: ["Army", "Navy", "Air"],
  regiments: [
    "Karnaphuli Regiment",
    "Ramna Regiment",
    "Sundarban Regiment",
    "Mainamati Regiment",
    "Mahasthangarh Regiment",
  ],
  battalions: [
    "15 BNCC Battalion",
    "14 BNCC Battalion",
    "16 BNCC Battalion",
    "17 BNCC Battalion",
  ],
  companies: ["A Company", "B Company", "C Company", "D Company", "E Company"],
  institutions: [
    "Cox's Bazar City College",
    "Cox's Bazar Government College",
    "Cox's Bazar Government Mohila College",
  ],
  platoons: [
    "Cox's Bazar City College Mixed Platoon",
    "Cox's Bazar City College Male Platoon",
    "Cox's Bazar City College Female Platoon",
  ],
  ranks: [
    "Cadet",
    "Lance Corporal",
    "Corporal",
    "Sergeant",
    "Cadet Under Officer (CUO)",
    "Cadet Adjutant",
    "Cadet Senior Under Officer",
  ],
  appointments: [
    "General Cadet",
    "Squad Leader",
    "Section Commander",
    "Platoon Quartermaster",
    "Platoon Sergeant",
    "Platoon Senior Cadet",
    "Drill Coordinator",
    "Flag Bearer",
  ],
};
