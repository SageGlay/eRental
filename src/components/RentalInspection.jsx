import { useLocale } from '../context/LocaleContext.jsx'
import { isPropertyCategory } from '../lib/listingLease.js'
import { rentalEventTime, timelineText } from '../lib/rentalTimeline.js'
import '../styles/rental-timeline.css'

const property = [
  ['Record keys, access cards and agreed access points.', 'Itala ang mga susi, access card at napagkasunduang daanan.'],
  ['Check visible damage, included fixtures and any relevant meter readings.', 'Suriin ang nakikitang pinsala, kasamang fixtures at kaugnay na reading ng metro.'],
]
const equipment = [
  ['Check working parts, controls and safety guards where applicable.', 'Suriin ang mga gumaganang bahagi, control at safety guard kung naaangkop.'],
  ['Count included attachments, cables or other accessories.', 'Bilangin ang kasamang attachment, kable at iba pang accessory.'],
]
const categories = {
  'vehicles-transportation': [
    ['Record the odometer and fuel or charge level.', 'Itala ang odometer at antas ng gasolina o charge.'],
    ['Check visible body and tyre condition and count the keys.', 'Suriin ang nakikitang kondisyon ng katawan at gulong at bilangin ang mga susi.'],
  ],
  'tools-machinery-equipment': equipment,
  'electronics-gadgets': equipment,
  'events-parties-recreation': [
    ['Count the pieces and any cables or accessories.', 'Bilangin ang mga piraso at anumang kable o accessory.'],
    ['Check that included equipment assembles and operates safely.', 'Suriin kung maayos na nabubuo at ligtas gamitin ang kasamang kagamitan.'],
  ],
  'clothing-special-occasion': [
    ['Check for stains, tears, and damaged fasteners.', 'Suriin kung may mantsa, punit o sirang pansara.'],
    ['Count the included pieces and accessories.', 'Bilangin ang kasamang piraso at accessory.'],
  ],
  'furniture-household': [
    ['Check visible damage, stability, and moving parts.', 'Suriin ang nakikitang pinsala, tibay at gumagalaw na bahagi.'],
    ['Count detachable parts and included accessories.', 'Bilangin ang natatanggal na bahagi at kasamang accessory.'],
  ],
}
const general = [
  ['Check for visible damage and verify any basic functions.', 'Suriin ang nakikitang pinsala at mga pangunahing function.'],
  ['Count the included items and accessories.', 'Bilangin ang mga kasamang item at accessory.'],
]
const copy = {
  handover: ['Handover inspection checklist', 'Checklist sa pag-abot'],
  return: ['Return inspection checklist', 'Checklist sa pagsasauli'],
  handoverNotes: ['Describe the condition you observed before the transfer in the evidence notes.', 'Ilarawan sa tala ng katibayan ang kondisyong nakita bago ang pag-abot.'],
  returnNotes: ['Compare your observations with the handover record and describe any differences in the evidence notes.', 'Ihambing ang mga nakita mo sa tala ng pag-abot at ilarawan ang anumang pagkakaiba sa tala ng katibayan.'],
  submitted: ['Evidence submitted', 'Naisumite ang katibayan'],
  renterAck: ['Receipt acknowledgment', 'Pagkilala sa pagtanggap'],
  ownerAck: ['Handover confirmation', 'Kumpirmasyon ng pag-abot'],
  reviewed: ['Evidence reviewed', 'Nasuri ang katibayan'],
  response: ['Return response', 'Tugon sa pagsasauli'],
  recorded: ['Condition recorded', 'Naitala ang kondisyon'],
  pending: ['Pending', 'Nakabinbin'],
  owner: ['Owner', 'May-ari'],
  renter: ['Renter', 'Umuupa'],
  reviewer: ['Independent reviewer', 'Tagasuring walang kinikilingan'],
}
const localized = (locale, values) => values[locale === 'fil' ? 1 : 0]

export default function RentalInspection({ booking, stage }) {
  const { locale } = useLocale()
  const category = booking.lease_snapshot?.category_slug ?? booking.listings?.categories?.slug
  const steps = isPropertyCategory(category) ? property
    : Object.hasOwn(categories, category) ? categories[category] : general

  return (
    <div className="rental-inspection">
      <strong>{localized(locale, copy[stage])}</strong>
      <ul>{steps.map(step => <li key={step[0]}>{localized(locale, step)}</li>)}</ul>
      <p className="detail__meta">{localized(locale, copy[stage + 'Notes'])}</p>
    </div>
  )
}

export function RentalEvidenceProvenance({ reference, records }) {
  const { locale } = useLocale()
  return (
    <dl className="secure-agreement__amounts rental-evidence-provenance">
      {records.map(([label, role, at]) => {
        const time = rentalEventTime(locale, at)
        return (
          <div key={label}>
            <dt>{localized(locale, copy[label])}</dt>
            <dd>
              {time ? <>{role && <>{localized(locale, copy[role])} · </>}<time dateTime={at}>{time}</time></>
                : at == null ? localized(locale, copy.pending) : timelineText(locale, 'unknownTime')}
            </dd>
          </div>
        )
      })}
      {reference && <div><dt>{timelineText(locale, 'reference')}</dt><dd>{reference}</dd></div>}
    </dl>
  )
}
