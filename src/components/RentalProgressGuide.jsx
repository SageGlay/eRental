import { useId } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { rentalNextStep } from '../lib/rentalNextStep.js'
import { rentalText } from '../lib/rentalRecordCopy.js'
import { continuationText } from '../lib/leaseContinuationCopy.js'
import { formatDate } from '../lib/format.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import RentalDisclosure from './RentalDisclosure.jsx'
import Icon from './Icon.jsx'
import '../styles/rental-progress.css'

const steps = [
  ['booking', 'Booking'],
  ['agreement', 'Agreement'],
  ['funding', 'Payment'],
  ['handover', 'Handover'],
  ['active', 'Active rental'],
  ['return', 'Return'],
  ['settlement', 'Settlement'],
]
const stateLabels = {
  past: 'Completed',
  current: 'Current',
  next: 'Upcoming',
  unknown: 'Not confirmed',
  unneeded: 'Not applicable',
}

export function RentalProgressSummary({ stage, title, detail, icon = 'clock', needsReview, children }) {
  const heading = useId()

  return (
    <section className="rental-progress" aria-labelledby={heading}>
      <div className="rental-progress__main" role="status">
        <span className={`rental-progress__flag${needsReview ? ' rental-progress__flag--review' : ''}`}>
          <Icon name={icon} size={16} />
          {stage}
        </span>
        <h2 id={heading}>{title}</h2>
        <p>{detail}</p>
      </div>
      {children}
    </section>
  )
}

export default function RentalProgressGuide({ booking, state, owner, selfService, lifecycle }) {
  const { locale } = useLocale()
  const tr = (message) => propertyCopy(locale, continuationText(locale, rentalText(locale, message)))
  const next = rentalNextStep(booking, state, owner, selfService, lifecycle)
  const stageIndex = steps.findIndex(([key]) => key === next.stage)
  const closedNormally = next.stage === 'closed' && !state?.settlement?.negotiated
    && state?.settlement?.outcome === 'completed'
  const continued = Boolean(state?.settlement?.continuation_id)
  const possession = lifecycle?.handover?.method === 'continued_occupancy'
  const needsReview = next.stage === 'review' || next.stage === 'unavailable'
  const currentStage = possession && next.stage === 'handover' ? 'Possession' : steps[stageIndex]?.[1]
    ?? (next.stage === 'closed' ? 'Settlement' : next.stage === 'review' ? 'Action paused' : 'Progress unavailable')

  function stepState(index) {
    if (continued && steps[index][0] === 'return') return 'unneeded'
    if (closedNormally) return 'past'
    if (stageIndex === -1) return 'unknown'
    if (index < stageIndex) return 'past'
    return index === stageIndex ? 'current' : 'next'
  }

  return (
    <RentalProgressSummary stage={tr(currentStage)} title={tr(next.title)}
      detail={next.date ? <>{tr(next.detail)} <time dateTime={next.date}>{formatDate(next.date)}</time> ({tr('Philippine time')}).</> : tr(next.detail)}
      icon={closedNormally ? 'check' : 'clock'} needsReview={needsReview}>
      <RentalDisclosure className="rental-progress__details" label={tr('Rental stages')}>
        <ol className="rental-progress__steps" aria-label={tr('Rental progress')}>
          {steps.map(([key, label], index) => {
            const step = stepState(index)
            return (
              <li key={key} data-state={step} aria-current={step === 'current' ? 'step' : undefined}>
                <span className="rental-progress__marker">
                  {step === 'past' && <Icon name="check" size={14} />}
                </span>
                <div><strong>{tr(possession && key === 'handover' ? 'Possession' : label)}</strong><span>{tr(stateLabels[step])}</span></div>
              </li>
            )
          })}
        </ol>
      </RentalDisclosure>
    </RentalProgressSummary>
  )
}
