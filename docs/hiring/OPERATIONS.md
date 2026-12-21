# Hiring workflow operations

## Private applicant documents

Application resumes are written to the configured private document adapter under a random `hiring/resumes/<uuid>.pdf` key. The hiring API stores only that private key and its checksum; the public application response and the general Admin job view do not contain the key or resume. Resume downloads and applicant records are available only to accounts explicitly changed to the isolated `HR` role through Super Admin access management. Grant and revoke actions revoke existing sessions. Resume reads, application views, status changes, and explicit deletion create redacted audit events.

The local storage adapter is encrypted at rest for development. Production must use the configured private S3-compatible adapter, a production-grade document key, and remote malware scanning. Do not configure a public bucket or expose object keys in logs.

## Retention and deletion

Automatic applicant retention/deletion is disabled. OORO's current privacy notice says a retention schedule is not defined; this implementation does not invent one. Before enabling automated deletion, an authorized operator must obtain and approve a documented retention schedule and update the privacy notice and operational controls. Until then, HR can explicitly delete an application and its private resume after confirming the action. The application row is removed, the file deletion is attempted through the private adapter, and a redacted immutable audit event remains. If deletion fails, investigate storage and database state before retrying.

## Role provisioning

Only a Super Admin may grant/revoke HR access. The feature reuses an existing active Admin account, changes its role to `HR`, stores the prior role, and revokes current sessions. HR accounts authenticate only through the separate hiring sign-in and have no `/api/admin/*` access. Revocation restores the prior role and revokes HR sessions. Do not grant HR access to Super Admin accounts or to the acting Super Admin.

## Database changes

Apply the hiring migration only to an approved disposable or deployment database after the normal review and release process. Never apply it directly to a shared or production database as part of local verification.
