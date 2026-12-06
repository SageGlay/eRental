import { hasUploadSignature } from './uploadSignature.js'
import { isLeaseDay } from './listingLease.js'

export const HANDOVER_BUCKET='secure-handover-photos'
export const MAX_PHOTO_BYTES=5*1024*1024
export const HANDOVER_CODE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function validateHandoverPhoto(file){
 if(!file||file.type!=='image/jpeg'||file.size<4||file.size>MAX_PHOTO_BYTES)throw Error('Choose a JPEG photograph up to 5 MB.')
 if(!await hasUploadSignature(file))throw Error('The file does not have a recognized JPEG header.')
}
export function isEvidencePhotoPath(path){
 if(typeof path!=='string')return false
 const segments=path.split('/')
 return segments.length===2&&HANDOVER_CODE.test(segments[0])&&segments[1].endsWith('.jpg')&&HANDOVER_CODE.test(segments[1].slice(0,-4))
}
export function handoverStatus(row){
 if(!row)return 'not_submitted'
 if(row.owner_confirmed_at&&!row.renter_ack_at)throw Error('Handover requires reconciliation.')
 return row.owner_confirmed_at?'awaiting_admin':row.renter_ack_at?'awaiting_owner':'awaiting_renter'
}
export function handoverPath(booking,id){
 if(typeof booking!=='string'||typeof id!=='string'||!HANDOVER_CODE.test(booking)||!HANDOVER_CODE.test(id))throw Error('Invalid evidence reference.')
 return booking+'/'+id+'.jpg'
}


const eligibilityStates = ['unavailable', 'paused', 'continued_occupancy', 'ended', 'requirements', 'scheduled', 'open']

export function readHandoverEligibility(record) {
 if (!record || !eligibilityStates.includes(record.status)
   || !['as_of', 'opens_on', 'closes_on'].every(key => isLeaseDay(record[key]))
   || record.opens_on > record.closes_on
   || ![null, 'submit', 'issue', 'confirm'].includes(record.action)
   || (record.action !== null && record.status !== 'open')) return null
 const usesEvidence = record.action === 'issue' || record.action === 'confirm'
 if (usesEvidence ? !HANDOVER_CODE.test(record.evidence_id ?? '') : record.evidence_id !== null) return null
 return record
}

export function handoverEligibilityNotice(eligibility) {
 switch (eligibility?.status) {
  case 'open':
   return null
  case 'scheduled':
   return { title: 'Handover scheduled', detail: 'Initial funding is confirmed. Handover opens on', date: eligibility.opens_on }
  case 'ended':
   return { title: 'Handover dates ended', detail: 'The agreed handover dates have ended. Check the recorded evidence and transaction options.' }
  case 'paused':
   return { title: 'Handover paused', detail: 'Check the hold, cancellation, dispute or settlement before taking another action.' }
  case 'requirements':
   return { title: 'Handover requirements pending', detail: 'Check the agreement, initial payments and account verification before handover.' }
  case 'continued_occupancy':
   return { title: 'Continued occupancy confirmation', detail: 'Check the linked lease and continued occupancy record.' }
  case 'unavailable':
   return { title: 'Handover unavailable', detail: 'Check the current booking status and any recorded evidence.' }
  default:
   return { title: 'Handover eligibility pending', detail: eligibility?.status === 'unknown'
    ? 'Handover eligibility could not be confirmed. Refresh handover to check again.'
    : 'Checking the current handover eligibility.' }
 }
}
