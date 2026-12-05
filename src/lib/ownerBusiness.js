import { isLeaseDay } from './listingLease.js'
import { spreadsheetCsv } from './secureDashboard.js'

const filipino = {
  'Owner business workspace': 'Workspace ng may-ari',
  'Published listings': 'Mga naka-publish na listing',
  'Private drafts': 'Mga pribadong draft',
  'Owner calendar': 'Kalendaryo ng may-ari',
  'Rental history': 'Kasaysayan ng rental',
  'Duplicate as draft': 'Kopyahin bilang draft',
  'Copying…': 'Kinokopya…',
  'Couldn’t confirm the draft copy. Retry to check the same copy.': 'Hindi nakumpirma ang kopya. Subukan muli para masuri ang parehong kopya.',
  'Loading draft…': 'Nilo-load ang draft…',
  'Couldn’t load this draft.': 'Hindi ma-load ang draft na ito.',
  'This draft is unavailable.': 'Hindi available ang draft na ito.',
  'This draft was published.': 'Na-publish na ang draft na ito.',
  'Open listing editor': 'Buksan ang editor ng listing',
  'My listings': 'Mga listing ko',
  'Edit listing draft': 'I-edit ang draft ng listing',
  'Review the copied details before publishing. Add only photos you have permission to use.': 'Suriin ang kinopyang detalye bago mag-publish. Magdagdag lang ng mga larawang may pahintulot kang gamitin.',
  'Restoring saved photos…': 'Ibinabalik ang mga naka-save na larawan…',
  'Selected photos are kept in this browser for this editor and uploaded when you save. Clearing browser data removes these local copies.': 'Nananatili ang mga napiling larawan sa browser na ito para sa editor at ia-upload kapag nag-save ka. Mabubura ang mga lokal na kopya kapag nilinis ang browser data.',
  'Photos are saved on this device and will be restored when you reopen this draft in this browser.': 'Naka-save ang mga larawan sa device na ito at maibabalik kapag binuksan muli ang draft sa browser na ito.',
  'Selected photos are saved on this device.': 'Naka-save ang mga napiling larawan sa device na ito.',
  'Restored 1 saved photo from this browser.': 'Naibalik ang 1 naka-save na larawan mula sa browser na ito.',
  'Couldn’t restore saved photos from this browser. You can select them again.': 'Hindi maibalik ang mga naka-save na larawan mula sa browser na ito. Maaari mong piliin muli ang mga ito.',
  'Couldn’t save selected photos on this device. Keep this editor open or select them again before leaving.': 'Hindi ma-save ang mga napiling larawan sa device na ito. Panatilihing bukas ang editor o piliin muli ang mga larawan bago umalis.',
  'The draft was saved, but its photos could not be saved on this device. Keep this editor open or select them again before leaving.': 'Na-save ang draft ngunit hindi na-save ang mga larawan sa device na ito. Panatilihing bukas ang editor o piliin muli ang mga larawan bago umalis.',
  'Couldn’t save this photo removal on this device. Keep this editor open until it is saved.': 'Hindi ma-save ang pagtanggal ng larawang ito sa device na ito. Panatilihing bukas ang editor hanggang ma-save ito.',
  'Couldn’t update saved photos on this device. Keep this editor open until it is saved.': 'Hindi ma-update ang mga naka-save na larawan sa device na ito. Panatilihing bukas ang editor hanggang ma-save ito.',
  'Couldn’t save the photo order on this device. Keep this editor open until it is saved.': 'Hindi ma-save ang pagkakasunod-sunod ng mga larawan sa device na ito. Panatilihing bukas ang editor hanggang ma-save ito.',
  'Some photos could not be saved on this device. Keep this editor open while the upload finishes.': 'May mga larawang hindi ma-save sa device na ito. Panatilihing bukas ang editor habang tinatapos ang pag-upload.',
  'A photo change could not be saved on this device. Keep this editor open until the upload is confirmed.': 'Hindi ma-save ang pagbabago sa larawan sa device na ito. Panatilihing bukas ang editor hanggang makumpirma ang pag-upload.',
  'All photos were uploaded, but local copies could not be cleared from this browser.': 'Na-upload ang lahat ng larawan ngunit hindi mabura ang mga lokal na kopya mula sa browser na ito.',
  'Restored 2 saved photos from this browser.': 'Naibalik ang 2 naka-save na larawan mula sa browser na ito.',
  'Restored 3 saved photos from this browser.': 'Naibalik ang 3 naka-save na larawan mula sa browser na ito.',
  'Restored 4 saved photos from this browser.': 'Naibalik ang 4 naka-save na larawan mula sa browser na ito.',
  'Restored 5 saved photos from this browser.': 'Naibalik ang 5 naka-save na larawan mula sa browser na ito.',
  'Restored 6 saved photos from this browser.': 'Naibalik ang 6 naka-save na larawan mula sa browser na ito.',
  'Restored 7 saved photos from this browser.': 'Naibalik ang 7 naka-save na larawan mula sa browser na ito.',
  'Restored 8 saved photos from this browser.': 'Naibalik ang 8 naka-save na larawan mula sa browser na ito.',
  'Restored 9 saved photos from this browser.': 'Naibalik ang 9 naka-save na larawan mula sa browser na ito.',
  'Restored 10 saved photos from this browser.': 'Naibalik ang 10 naka-save na larawan mula sa browser na ito.',

  'Save private draft': 'I-save ang pribadong draft',
  'Your draft is private. Selected photos are stored locally in this browser and uploaded when you publish.': 'Pribado ang draft. Naka-save nang lokal sa browser na ito ang mga napiling larawan at ia-upload kapag nag-publish ka.',
  'Draft saved. Find it under Private drafts in My listings.': 'Na-save ang draft. Makikita ito sa Mga pribadong draft sa Mga listing ko.',
  'The draft changed in another session. Reopen it from My listings before saving again.': 'Nagbago ang draft sa ibang session. Buksan ito muli mula sa Mga listing ko bago mag-save.',
  'Couldn’t confirm that the draft was saved. Retry here to keep the same draft.': 'Hindi nakumpirma ang pag-save. Subukan ulit dito para manatili ang parehong draft.',
  'Review the draft’s amounts and category before publishing.': 'Suriin ang mga halaga at kategorya bago mag-publish.',
  'Use a price and deposit with up to two decimal places.': 'Gumamit ng presyong hanggang dalawang decimal para sa upa at deposito.',
  'Loading drafts…': 'Nilo-load ang mga draft…',
  'Couldn’t load private drafts.': 'Hindi ma-load ang mga pribadong draft.',
  'No saved drafts yet.': 'Wala pang na-save na draft.',
  'Save a draft while creating a listing or duplicate one from your published listings.': 'Mag-save ng draft habang gumagawa ng listing o kopyahin ang naka-publish na listing.',
  'Untitled draft': 'Draft na walang pamagat',
  'Create a listing': 'Gumawa ng listing',
  'Resume draft': 'Ipagpatuloy ang draft',
  'Last saved': 'Huling na-save',
  'Previous': 'Nakaraan',
  'Next': 'Susunod',
  'Page': 'Pahina',
  'Start date': 'Petsa ng simula',
  'End date': 'Petsa ng pagtatapos',
  'Listing': 'Listing',
  'All listings': 'Lahat ng listing',
  'Apply dates': 'Ilapat ang mga petsa',
  'Choose an inclusive date range of up to 366 days.': 'Pumili ng saklaw na hanggang 366 araw, kasama ang simula at pagtatapos.',
  'Loading schedule…': 'Nilo-load ang iskedyul…',
  'Couldn’t load these records.': 'Hindi ma-load ang mga record na ito.',
  'No entries in these dates.': 'Walang record sa mga petsang ito.',
  'Dates use Philippine time. Pending requests do not reserve dates.': 'Oras ng Pilipinas ang mga petsa. Walang reserbasyon ang pending na request.',
  'See rental records for your listings. Personal contact details are managed within the rental and messaging flows.': 'Tingnan ang mga rental record ng iyong mga listing. Nasa rental at messaging ang pamamahala sa personal na detalye sa pakikipag-ugnayan.',
  'Pending': 'Pending',
  'Confirmed': 'Kumpirmado',
  'Declined': 'Tinanggihan',
  'Cancelled': 'Kinansela',
  'Completed': 'Tapos na',
  'Maintenance': 'Maintenance',
  'Renovation': 'Renovation',
  'Personal use': 'Personal na gamit',
  'Temporary closure': 'Pansamantalang sarado',
  'Other block': 'Ibang uri ng block',
  'Conflicts with a reservation or date block': 'Kasabay ng reserbasyon o date block',
  'Rental record': 'Rental record',
  'Manage dates': 'Pamahalaan ang mga petsa',
  'Fixed-term lease': 'Lease na may takdang panahon',
  'Download displayed listings (CSV)': 'I-download ang mga nakikitang listing (CSV)',
  'Exports up to 250 displayed listings. Narrow your filters to export.': 'Hanggang 250 nakikitang listing ang puwedeng i-export. Paliitin ang saklaw ng mga filter.',
  'Business rental profile': 'Profile ng negosyong nagpapaupa',
  'Report periods use Philippine dates. Reservation utilization divides currently reserved listing-days by eligible listing-days from creation within the selected period. It is an estimate, not verified occupancy.': 'Gumagamit ang ulat ng mga petsa sa Pilipinas. Hinahati ang mga araw na may reserbasyon sa mga araw na saklaw mula nang ginawa ang listing. Tantiya ito, hindi kumpirmadong occupancy.',
  'Funding, releases and refunds are counted once on their recorded dates. All amounts come from the simulated ledger.': 'Isang beses binibilang ang funding, release at refund sa naitalang petsa ng bawat isa. Mula sa simulated ledger ang lahat ng halaga.',
  'The denominator includes currently nonremoved inventory. Cancelled rentals are excluded, and historical availability is not reconstructed.': 'Saklaw ng denominator ang mga listing na hindi pa inaalis. Hindi kasama ang mga kinanselang rental at hindi binubuo muli ang lumang availability.',
  'Application conversion uses the current accepted or completed share of applications submitted in the period. Inquiry threads are counted when opened.': 'Batay ang application conversion sa kasalukuyang tinanggap o natapos na bahagi ng mga aplikasyong ipinasa sa saklaw. Binibilang ang inquiry thread sa araw na binuksan ito.',
  'Views count at most one signed-in nonowner viewer per listing per Philippine day. Incomplete periods are unavailable.': 'Isang tingin kada naka-sign in na hindi may-ari ang binibilang sa bawat listing at araw sa Pilipinas. Hindi available ang kulang na saklaw.',
  'View coverage started': 'Simula ng saklaw ng mga view',
}

export const ownerBusinessText = (locale, value) => locale === 'fil' ? filipino[value] || value : value
export const ownerWorkspaceDateError = 'Choose an inclusive date range of up to 366 days.'
export const MAX_INVENTORY_EXPORT = 250

export function portfolioRange(start, end) {
  if (!isLeaseDay(start) || !isLeaseDay(end) || start > end || Date.parse(end) - Date.parse(start) > 365 * 86400000) {
    throw Error(ownerWorkspaceDateError)
  }
  return { p_start: start, p_end: end }
}

export function inventoryCsv(listings) {
  if (listings.length > MAX_INVENTORY_EXPORT) throw Error('Inventory is too large to export.')
  return spreadsheetCsv([
    ['Listing ID', 'Title', 'Category', 'Rental arrangement', 'Status', 'Advertised rate PHP', 'Rate period'],
    ...listings.map(listing => [
      listing.id, listing.title, listing.categories?.name, listing.rental_arrangement || 'standard',
      listing.status, listing.price, listing.price_period,
    ]),
  ])
}
