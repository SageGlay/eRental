export const PAYMENT_METHODS={cash:'Cash (simulated)',ewallet:'E-wallet (simulated)',bank_transfer:'Bank transfer (simulated)'}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function paymentReviewArgs(bookingId,proofId,decision,note){
 if(typeof bookingId!=='string'||typeof proofId!=='string'||!uuid.test(bookingId)||!uuid.test(proofId))throw Error('Invalid rental reference.')
 if(!['confirmed','rejected'].includes(decision))throw Error('Invalid review decision.')
 const text=typeof note==='string'?note.trim():''
 if(text.length>500||(decision==='rejected'&&!text))throw Error('Enter a rejection reason of up to 500 characters.')
 return {p_booking:bookingId,p_proof:proofId,p_decision:decision,p_note:text||null}
}
