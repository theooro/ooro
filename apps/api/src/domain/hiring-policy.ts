/** Hiring access is deliberately separate from the broad admin role group. */
export const canManageJobs = (role: string) => role === 'ADMIN' || role === 'SUPER_ADMIN'
export const canAccessApplicants = (role: string) => role === 'HR'
export const HIRING_RESUME_LIMIT = 5 * 1024 * 1024
export type HiringJobStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'ARCHIVED'
const transitions: Record<HiringJobStatus, readonly HiringJobStatus[]> = {
  DRAFT: ['PUBLISHED', 'ARCHIVED'], PUBLISHED: ['CLOSED'], CLOSED: ['PUBLISHED', 'ARCHIVED'], ARCHIVED: [],
}
export function canTransitionJob(from: HiringJobStatus, to: HiringJobStatus) { return transitions[from].includes(to) }
/** Do not trust the uploaded filename or MIME alone. Only PDF is supported. */
export function validResume(content: Buffer, contentType: string): boolean {
  return contentType === 'application/pdf' && content.length > 8 && content.length <= HIRING_RESUME_LIMIT
    && content.subarray(0, 5).equals(Buffer.from('%PDF-')) && content.subarray(-1024).includes(Buffer.from('%%EOF'))
}
