import {rentalNextStep} from '../lib/rentalNextStep.js'
import {formatDate} from '../lib/format.js'
import '../styles/rental-progress.css'

const steps=[['booking','Booking'],['agreement','Agreement'],['funding','Initial funding'],['handover','Handover'],['active','Rental'],['return','Return'],['settlement','Settlement']]
export default function RentalProgressGuide({booking,state,owner,selfService,lifecycle}){
 const next=rentalNextStep(booking,state,owner,selfService,lifecycle)
 const index=steps.findIndex(([key])=>key===(next.stage==='closed'?'settlement':next.stage))
 return <section className="rental-progress" aria-label="Rental progress and next action">
  <div className="rental-progress__heading">
   <div><h3>Rental progress</h3><p>{booking.listings?.title||'Rental record'} · {formatDate(booking.start_date)} – {formatDate(booking.end_date)}</p></div>
   <span className="rental-progress__role">{owner?'Owner view':'Renter view'}</span>
  </div>
  <ol className="rental-progress__steps">
   {steps.map(([key,label],i)=><li key={key} aria-current={index===i?'step':undefined}><span>{i+1}</span>{label}</li>)}
  </ol>
  <div className="rental-progress__next" role="status">
   <strong>Next action · {next.title}</strong><p>{next.detail}</p>
  </div>
 </section>
}
