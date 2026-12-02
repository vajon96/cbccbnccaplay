/**
 * Firestore Security Rules Test Specification (TDD Security Suite)
 * Documents and verifies expected ALLOW / PERMISSION_DENIED outcomes against firestore.rules.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actor: 'unauthenticated' | 'cadet_A' | 'cadet_B' | 'moderator' | 'admin' | 'super_admin';
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'SEC-01',
    title: 'Unauthenticated list on applicants PII collection',
    collection: 'applicants',
    operation: 'list',
    actor: 'unauthenticated',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-02',
    title: 'Cross-tenant read of another cadet applicant or admission profile',
    collection: 'admissions',
    operation: 'get',
    actor: 'cadet_B',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-03',
    title: 'Non-admin self-promotion in users profile collection',
    collection: 'users',
    operation: 'update',
    actor: 'cadet_A',
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-04',
    title: 'Non-admin self-promotion in admins collection',
    collection: 'admins',
    operation: 'create',
    actor: 'cadet_A',
    payload: { name: 'Attacker', role: 'super_admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-05',
    title: 'Applicant self-approval status forgery on create',
    collection: 'applicants',
    operation: 'create',
    actor: 'cadet_A',
    payload: { ownerUid: 'cadet_A', status: 'Approved', role: 'cadet' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-06',
    title: 'Public visitor reading or listing contact_messages PII',
    collection: 'contact_messages',
    operation: 'list',
    actor: 'unauthenticated',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-07',
    title: 'Moderator modifying system_settings operational flags',
    collection: 'system_settings',
    operation: 'update',
    actor: 'moderator',
    payload: { maintenanceMode: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-08',
    title: 'Moderator reviewing and marking contact_messages as read',
    collection: 'contact_messages',
    operation: 'update',
    actor: 'moderator',
    payload: { status: 'read', handledBy: 'mod_1' },
    expected: 'ALLOW',
  },
  {
    id: 'SEC-09',
    title: 'Candidate reading raw question_bank / exam_answer_keys',
    collection: 'exam_answer_keys',
    operation: 'get',
    actor: 'cadet_A',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-10',
    title: 'Candidate modifying published exam_results score',
    collection: 'exam_results',
    operation: 'update',
    actor: 'cadet_A',
    payload: { obtainedMarks: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-11',
    title: 'Non-admin jumping sequential ID counter by > 1',
    collection: 'counters',
    operation: 'update',
    actor: 'cadet_A',
    payload: { currentId: 9999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-12',
    title: 'Non-admin system_settings or cms_settings tampering',
    collection: 'system_settings',
    operation: 'update',
    actor: 'cadet_A',
    payload: { siteTitle: 'Hijacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-13',
    title: 'Cross-tenant read of another cadet activity_logs history',
    collection: 'activity_logs',
    operation: 'list',
    actor: 'cadet_B',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-14',
    title: 'Cadet forging approved status on pending_profile_changes create',
    collection: 'pending_profile_changes',
    operation: 'create',
    actor: 'cadet_A',
    payload: { ownerUid: 'cadet_A', status: 'approved' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-15',
    title: 'Cadet reading own activity_logs scoped by ownerUid',
    collection: 'activity_logs',
    operation: 'list',
    actor: 'cadet_A',
    expected: 'ALLOW',
  },
  {
    id: 'SEC-16',
    title: 'Unauthenticated visitor reading ansarVdpQuestionBank or ansarVdpTestKeys',
    collection: 'ansarVdpQuestionBank',
    operation: 'list',
    actor: 'unauthenticated',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-17',
    title: 'Public visitor reading enabled ansarVdpTests shell',
    collection: 'ansarVdpTests',
    operation: 'get',
    actor: 'unauthenticated',
    expected: 'ALLOW',
  },
  {
    id: 'SEC-18',
    title: 'Non-admin forging ansarVdpAttempts score directly in Firestore',
    collection: 'ansarVdpAttempts',
    operation: 'create',
    actor: 'cadet_A',
    payload: { attemptId: 'att-1', testId: 'AVD-0001', candidateName: 'Test', status: 'submitted', obtainedMarks: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-19',
    title: 'Non-admin forging 1-to-1 cadet_profile_links document directly',
    collection: 'cadet_profile_links',
    operation: 'create',
    actor: 'cadet_A',
    payload: { userId: 'cadet_A', permanentUserId: 'CBCC-USR-1', cadetRecordId: 'REC-1', cadetProfileId: 'cadet_A', cadetNumber: '23154352', status: 'ACTIVE' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-20',
    title: 'Claimed cadet attempting to overwrite immutable originalPhotoUrl on central_cadet_records',
    collection: 'central_cadet_records',
    operation: 'update',
    actor: 'cadet_A',
    payload: { originalPhotoUrl: 'https://evil.example/fake.jpg' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'SEC-21',
    title: 'Cadet forging ORIGINAL entry in cadet_photo_history',
    collection: 'cadet_photo_history',
    operation: 'create',
    actor: 'cadet_A',
    payload: { cadetRecordId: 'REC-1', cadetNumber: '23154352', userId: 'cadet_A', photoUrl: '/api/media/file/a.jpg', photoType: 'ORIGINAL', approvalStatus: 'APPROVED', versionNumber: 1 },
    expected: 'PERMISSION_DENIED',
  },
];


