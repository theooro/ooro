import { ApiError } from '../errors.js'

/** Refuses a step to anyone who already took an earlier one in the same transaction of money. */
export function secondPerson(actorId: string, ...earlier: Array<string | null | undefined>) {
  if (earlier.includes(actorId)) throw new ApiError('SECOND_PERSON_REQUIRED', 'Someone else must approve this: you started it', 403)
}
