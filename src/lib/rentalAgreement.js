export const MAX_AGREEMENT_BYTES = 5 * 1024 * 1024
export const CONDITIONS = { good:'Good condition', wear:'Minor wear', existing_damage:'Existing damage', damaged:'Damaged', other:'Other' }
export async function validateAgreementPdf(file) {
  if (!file || file.type !== 'application/pdf' || file.size < 5 || file.size > MAX_AGREEMENT_BYTES)
    throw new Error('Choose a PDF up to 5 MB.')
  const bytes = new Uint8Array(await file.slice(0,5).arrayBuffer())
  if (String.fromCharCode(...bytes) !== '%PDF-') throw new Error('The file is not a recognized PDF.')
}
export function rentalProgress(agreement, handovers) {
  const mutual = Boolean(agreement?.owner_accepted_at && agreement?.renter_accepted_at)
  const checkedIn = handovers.some(row => row.stage === 'check_in')
  const checkedOut = handovers.some(row => row.stage === 'check_out')
  return { mutual, checkedIn, checkedOut, canComplete: mutual && checkedIn && checkedOut }
}
