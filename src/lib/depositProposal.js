// Display only: no authorization, funding or settlement calculation.
// The contractual deposit is not a claim that funds have been received.
export function depositProposal(deposit,claim){
 if(!Number.isSafeInteger(deposit)||deposit<0||!Number.isSafeInteger(claim)||claim<0||claim>deposit)return null
 return {deposit,claim,remainder:deposit-claim}
}
