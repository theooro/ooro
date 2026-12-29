/** Handling stages shared by the API and the admin page. A case moves one step at a time. */
export const caseKinds = ['support', 'safety', 'roadside'] as const
export type CaseKind = (typeof caseKinds)[number]
export const caseStages = ['CREATED', 'ACKNOWLEDGED', 'ASSIGNED', 'RESOLVED'] as const
export type CaseStage = (typeof caseStages)[number]

/** New rows keep their original stored value (OPEN or REQUESTED), which field apps already receive. */
export const caseStage = (status: string): CaseStage =>
  status === 'ACKNOWLEDGED' || status === 'ASSIGNED' || status === 'RESOLVED' ? status : 'CREATED'

/** Reassignment is the only move that does not change the stage. */
export function canMoveCase(from: CaseStage, to: CaseStage) {
  return (from === 'ASSIGNED' && to === 'ASSIGNED') || caseStages.indexOf(to) === caseStages.indexOf(from) + 1
}
