import { hasUploadSignature } from './uploadSignature.js'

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
