export const EVALUATION_DIMENSIONS = [
  {key:'payment', label:'Payment experience'},
  {key:'conduct', label:'Conduct'},
  {key:'care', label:'Property or item care'},
]
export function evaluationArgs(bookingId, ratings) {
  if (typeof bookingId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) throw new Error('Rental reference unavailable.')
  const {payment,conduct,care} = ratings
  if (![payment,conduct,care].every(n=>Number.isInteger(n)&&n>=1&&n<=5)) throw new Error('Choose all three ratings from 1 to 5.')
  return {p_booking:bookingId,p_payment:payment,p_conduct:conduct,p_care:care}
}
