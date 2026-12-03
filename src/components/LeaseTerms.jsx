import { useId } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { formatDate, formatPrice } from '../lib/format.js'
import { formatRange } from '../lib/bookings.js'
import { leaseText } from '../lib/leasePresentation.js'
import { categoryFields, fieldsFor } from '../data/categoryFields.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import '../styles/lease-terms.css'

const peso = amount => formatPrice(amount / 100)

export default function LeaseTerms({ lease, schedule = false, showProperty = false }) {
  const { locale } = useLocale()
  const heading = useId()
  const tr = message => leaseText(locale, message)
  const metrics = [
    ['Monthly rent', peso(lease.monthly_centavos)],
    ['Contractual rent', peso(lease.rental_centavos)],
    ['Advance rent', peso(lease.initial_centavos - lease.deposit_centavos)],
    ['Security deposit', peso(lease.deposit_centavos)],
    ['Total obligations', peso(lease.total_centavos)],
    ['Required before handover', peso(lease.initial_centavos)],
  ]
  const fields = lease.category_slug ? fieldsFor(lease.category_slug) : Object.values(categoryFields).flat()
  const property = new Map()
  if (showProperty && lease.property_details) {
    for (const { key, label } of fields) {
      const value = lease.property_details[key]
      if (!property.has(key) && ((typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isFinite(value)))) {
        property.set(key, { label, value })
      }
    }
  }

  return (
    <div className="lease-terms">
      <dl className="lease-terms__metrics">
        {metrics.map(([label, value]) => <div key={label}><dt>{tr(label)}</dt><dd>{value}</dd></div>)}
      </dl>
      {schedule && (
        <section className="lease-terms__schedule" aria-labelledby={heading}>
          <h3 id={heading}>{tr('Calendar-month payment schedule')}</h3>
          <p className="detail__meta">{tr('Billing anchor')} {formatDate(lease.start_date)} · {tr('Billing periods')} {lease.schedule.length}</p>
          <ol>
            {lease.schedule.map(period => (
              <li key={period.installment_no}>
                <strong>{tr('Rental installment')} {period.installment_no}</strong>
                <span>{formatRange(period.start_date, period.end_date)}</span>
                <span>{tr('Payment due')} {formatDate(period.due_date)}</span>
                <strong>{peso(period.amount_centavos)}</strong>
                {(period.installment_no <= lease.advance_months || period.prorated) && (
                  <small>{[period.installment_no <= lease.advance_months && tr('Advance rent'), period.prorated && tr('Partial period')].filter(Boolean).join(' · ')}</small>
                )}
              </li>
            ))}
            {lease.deposit_centavos > 0 && (
              <li><strong>{tr('Security deposit')}</strong><span /><span>{tr('Payment due')} {formatDate(lease.start_date)}</span><strong>{peso(lease.deposit_centavos)}</strong></li>
            )}
          </ol>
        </section>
      )}
      {property.size > 0 && (
        <section>
          <h3>{tr('Property details at application')}</h3>
          <dl className="lease-terms__metrics">
            {[...property].map(([key, { label, value }]) => <div key={key}><dt>{propertyCopy(locale, label)}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>
      )}
      {showProperty && typeof lease.listing_terms === 'string' && lease.listing_terms.trim() && (
        <section><h3>{tr('Listing conditions at application')}</h3><p className="prewrap">{lease.listing_terms}</p></section>
      )}
      <p className="detail__meta">{tr('Advance rent pays the first agreed installments. The deposit is a separate obligation.')}</p>
    </div>
  )
}
