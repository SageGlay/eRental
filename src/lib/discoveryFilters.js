import { fieldsFor } from '../data/categoryFields.js'
import { isLeaseDay, leaseDateBounds } from './listingLease.js'
import { manilaToday } from './secureDashboard.js'
import { propertyCopy } from './propertyCopy.js'

const searchableField = {
  'vehicles-transportation': 'vehicleType',
  'residential-properties': 'propertyType',
  'commercial-properties': 'spaceType',
  'land-lots': 'fencing',
  'tools-machinery-equipment': 'operatorIncluded',
  'events-parties-recreation': 'setupIncluded',
}

const filipino = {
  'Rental start': 'Simula ng upa',
  'Rental end (inclusive)': 'Katapusan ng upa (kasama ang petsa)',
  'Rental dates': 'Mga petsa ng upa',
  'Choose both rental dates.': 'Piliin ang dalawang petsa ng upa.',
  'Choose a rental start date that is today or later.': 'Pumili ng simula ng upa ngayong araw o mas huli.',
  'Choose an end date on or after the start date.': 'Pumili ng katapusan na kasabay o pagkatapos ng simula.',
  'Choose a rental range of up to twelve months.': 'Pumili ng tagal ng upa na hanggang labindalawang buwan.',
  'Choose a supported option for this category.': 'Pumili ng available na opsyon para sa kategoryang ito.',
  'Choose an area of up to 160 characters.': 'Maglagay ng lugar na hanggang 160 karakter.',
  'Enter a search of up to 120 characters.': 'Maglagay ng paghahanap na hanggang 120 karakter.',
  'Enter a price from zero to ₱9,999,999,999.99.': 'Maglagay ng presyo mula zero hanggang ₱9,999,999,999.99.',
  'Choose a valid price period or sort order.': 'Pumili ng wastong panahon ng bayad o ayos ng mga resulta.',
  'Vehicle type': 'Uri ng sasakyan',
  Motorcycle: 'Motorsiklo',
  Car: 'Kotse',
  Truck: 'Trak',
  Bicycle: 'Bisikleta',
  'Operator included': 'May kasamang operator',
  'Setup included': 'Kasama ang pag-set up',
  'Estimated total': 'Tinatayang kabuuan',
  'Estimate unavailable': 'Hindi makuha ang tantiya',
  'Estimates include the listed deposit. Payments are simulated. Review current charges and availability before applying.': 'Kasama sa tantiya ang nakalistang deposito. Simulasyon ang mga bayad. Suriin ang kasalukuyang singil at availability bago mag-apply.',
}

export function discoveryCopy(locale, text) {
  return locale === 'fil' && Object.hasOwn(filipino, text) ? filipino[text] : propertyCopy(locale, text)
}

export function discoveryFacet(slug) {
  return fieldsFor(slug).find(field => field.key === searchableField[slug] && field.options?.length)
}

export function discoveryDateProblem(start, end, asOf = manilaToday()) {
  if (!start && !end) return null
  if (!isLeaseDay(start) || !isLeaseDay(end)) {
    return [isLeaseDay(start) ? 'end' : 'start', 'Choose both rental dates.']
  }
  if (start < asOf) return ['start', 'Choose a rental start date that is today or later.']
  if (end < start) return ['end', 'Choose an end date on or after the start date.']
  const { max } = leaseDateBounds(start, 12, 12)
  if (end > '9998-12-31' || !max || Date.parse(end) - Date.parse(max) > 86_400_000) {
    return ['end', 'Choose a rental range of up to twelve months.']
  }
  return null
}

export function discoveryDatesFromUrl(params) {
  const start = params.get('start') ?? ''
  const end = params.get('end') ?? ''
  return start && end && !discoveryDateProblem(start, end) ? { start, end } : null
}

export function parseAvailabilityPage(data) {
  if (!Number.isSafeInteger(data?.total_count) || data.total_count < 0
    || !Array.isArray(data.items) || data.items.length > 12 || data.items.length > data.total_count
    || data.items.some(row => !row?.id || row.status !== 'available')) {
    throw new Error('Invalid rental availability response')
  }
  return { rows: data.items, total: data.total_count }
}
