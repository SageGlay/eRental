export const SCREENING_FIELDS = [
  { bit: 1, label: 'Rental purpose' },
  { bit: 2, label: 'Number of users or occupants' },
  { bit: 4, label: 'Acknowledge rental rules' },
]
export const PURPOSES = { personal: 'Personal use', work: 'Work or business', event: 'Event', other: 'Other' }

export function buildApplicationAnswers(mask, draft, terms) {
  if (!Number.isInteger(mask) || mask < 0 || mask > 7) throw new Error('Rental requirements are unavailable.')
  const answers = {}
  if (mask & 1) {
    if (!Object.hasOwn(PURPOSES, draft.purpose || '')) throw new Error('Select a rental purpose.')
    answers.purpose = draft.purpose
  }
  if (mask & 2) {
    if (!/^[1-9][0-9]{0,3}$/.test(String(draft.people_count || ''))) throw new Error('Enter a whole number of users from 1 to 9999.')
    answers.people_count = Number(draft.people_count)
  }
  if (mask & 4) {
    if (draft.rules_acknowledged !== true) throw new Error('Review and acknowledge the rental rules.')
    answers.rules_acknowledged = true
    answers.rules_text = terms ?? ''
  }
  return answers
}
