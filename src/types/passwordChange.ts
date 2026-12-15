export type PasswordChangeRequestStatus =
  | "Pending"
  | "Approved"
  | "Rejected"
  | "Completed"
  | "Expired";

export type PasswordSecurityNotificationEvent =
  | "REQUEST_SUBMITTED"
  | "REQUEST_UNDER_REVIEW"
  | "REQUEST_APPROVED"
  | "REQUEST_REJECTED"
  | "PASSWORD_CHANGED"
  | "APPROVAL_EXPIRED";

export interface PasswordChangeRequestRecord {
  requestId: string;
  userUid: string;
  userId: string;
  cadetNumber: string;
  displayName: string;
  photoUrl?: string;
  maskedEmail: string;
  accountType?: string;
  registrationDate?: string;
  requestReason?: string;
  status: PasswordChangeRequestStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  rejectionReason?: string;
  authorizationExpiresAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export interface PasswordChangeRequestEnriched extends PasswordChangeRequestRecord {
  accountSummary?: {
    permanentUserId?: string;
    role?: string;
    accountStatus?: string;
    cadetStatus?: string;
    linkingStatus?: string;
    institution?: string;
    registrationNumber?: string;
    phone?: string;
    createdAt?: string;
  };
  userHistory?: PasswordChangeRequestRecord[];
}

export interface PasswordSecurityNotification {
  id: string;
  ownerUid: string;
  requestId: string;
  event: PasswordSecurityNotificationEvent;
  title: string;
  message: string;
  type: "Security" | "Success" | "Alert" | "Notice";
  isRead: boolean;
  createdAtIso: string;
}

export interface PasswordChangeAuthorizationProof {
  requestId: string;
  userUid: string;
  authorizationToken: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface PasswordStrengthResult {
  score: number; // 0-5
  valid: boolean;
  label: "Very Weak" | "Weak" | "Fair" | "Strong" | "Very Strong";
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
  errors: string[];
}
