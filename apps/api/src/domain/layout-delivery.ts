import { createHash } from 'node:crypto'
import { validateLayoutDraft } from './layout-studio.js'

const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, value]) => [k, canonical(value)])) : v
export function standardLayoutDelivery(assignment: { id: string; revision: { id: string; revision: number; contract: unknown }; template: { state: string } } | undefined) {
  if (!assignment || assignment.template.state === 'ARCHIVED') return null
  const result = validateLayoutDraft(assignment.revision.contract)
  if (!result.draft || result.issues.length || result.draft.mode !== 'STANDARD') return null
  const contractJson = JSON.stringify(canonical(result.draft))
  return { assignmentId: assignment.id, revisionId: assignment.revision.id, revision: assignment.revision.revision, contractHash: createHash('sha256').update(contractJson).digest('hex'), contractJson }
}
