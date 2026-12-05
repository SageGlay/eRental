import { translateKnown } from './localization.js'

const filipino = Object.freeze({
  'Pending': 'Nakabinbin',
  'Review physical handovers, continued occupancy and eligible simulated releases.': 'Suriin ang aktuwal na pag-abot, patuloy na paninirahan at mga maaaring simuladong release.',
  'Custody continued from the prior lease without a new condition inspection.': 'Nagpatuloy ang paninirahan mula sa naunang lease at walang bagong pagsusuri ng kondisyon.',
  'Continued occupancy': 'Patuloy na paninirahan',
  'Refresh occupancy record': 'I-refresh ang tala ng paninirahan',
  'Checking continued occupancy…': 'Sinusuri ang patuloy na paninirahan…',
  'Continued occupancy could not be checked. Refresh the record to retry.': 'Hindi nasuri ang patuloy na paninirahan. I-refresh ang tala para subukan ulit.',
  'Original lease record': 'Tala ng orihinal na lease',
  'Use this process only if the renter has remained in possession from the previous term. Both parties must confirm before an administrator can review it.': 'Gamitin lamang ito kung tuloy-tuloy ang paninirahan ng umuupa mula sa naunang termino. Kailangang magkumpirma ang parehong partido bago ito masuri ng administrator.',
  'Original simulated deposit for full refund after review': 'Orihinal na simuladong deposito para sa buong refund pagkatapos suriin',
  'The renewed term has a separate deposit. Neither deposit is used to pay the other.': 'May sariling deposito ang bagong termino. Walang depositong ginagamit para bayaran ang isa pa.',
  'I confirm the renter remained in possession and agree to a full simulated refund of the original deposit after review.': 'Kinukumpirma kong tuloy-tuloy ang paninirahan ng umuupa. Sumasang-ayon ako sa buong simuladong refund ng orihinal na deposito pagkatapos suriin.',
  'Record owner confirmation': 'Itala ang kumpirmasyon ng may-ari',
  'Record renter confirmation': 'Itala ang kumpirmasyon ng umuupa',
  'Waiting for the owner to start the occupancy confirmation.': 'Hinihintay na simulan ng may-ari ang kumpirmasyon ng paninirahan.',
  'Waiting for the renter to confirm continued occupancy.': 'Hinihintay na kumpirmahin ng umuupa ang patuloy na paninirahan.',
  'Both confirmations are recorded. An independent administrator will review the transition and separate payments.': 'Naitala ang parehong kumpirmasyon. Susuriin ng hiwalay na administrator ang paglipat at magkahiwalay na bayad.',
  'Continued occupancy approved. The prior term has a separate settlement.': 'Naaprubahan ang patuloy na paninirahan. May hiwalay na settlement ang naunang termino.',
  'The prior term must be reconciled, the new term must have started and been funded, and both records must be clear of holds and open disputes.': 'Kailangang magtugma ang mga tala ng naunang termino, nagsimula at nabayaran ang bagong termino, at walang hold o bukas na dispute sa parehong tala.',
  'The update could not be confirmed. Check the refreshed record before retrying.': 'Hindi makumpirma ang update. Suriin ang na-refresh na tala bago subukan ulit.',
  'Owner confirmation': 'Kumpirmasyon ng may-ari',
  'Renter confirmation': 'Kumpirmasyon ng umuupa',
  'Continued occupancy approved': 'Aprubado ang patuloy na paninirahan',
  'Continued occupancy confirmation': 'Kumpirmasyon ng patuloy na paninirahan',
  'Check both lease records and confirm the transition before any settlement.': 'Suriin ang parehong tala ng lease at kumpirmahin ang paglipat bago ang settlement.',
  'Continued occupancy under review': 'Sinusuri ang patuloy na paninirahan',
  'The new term runs under its own agreement, obligations and deposit.': 'May sariling kasunduan, obligasyon, at deposito ang bagong termino.',
  'Closed through continued occupancy': 'Isinara dahil sa patuloy na paninirahan',
  'The original deposit was fully refunded in the simulation. Possession continued under the linked term.': 'Na-refund nang buo ang orihinal na deposito sa simulasyon. Nagpatuloy ang paninirahan sa nakaugnay na termino.',
  'Initial funding confirmed. Review the possession and release records below.': 'Kumpirmado ang paunang bayad. Suriin ang tala ng paghawak at release sa ibaba.',
  'Possession': 'Pagkakaroon ng item o tirahan',
  'Not applicable': 'Hindi naaangkop',
  'Awaiting continuation review': 'Hinihintay ang pagsusuri sa pagpapatuloy',
  'Linked prior lease': 'Nakaugnay na naunang lease',
  'Approve continuation and settle prior deposit': 'Aprubahan ang pagpapatuloy at i-settle ang naunang deposito',
  'Approve continued occupancy, record the new initial rental release and fully refund the prior deposit in the simulation. The new deposit remains held.': 'Aprubahan ang patuloy na paninirahan, itala ang unang release ng bagong rental, at i-refund nang buo ang naunang deposito sa simulasyon. Mananatiling naka-hold ang bagong deposito.',
})

export function continuationText(locale, message) {
  return locale === 'fil' && Object.hasOwn(filipino, message) ? filipino[message] : translateKnown(locale, message)
}
