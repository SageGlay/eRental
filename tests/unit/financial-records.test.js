import test from 'node:test'
import assert from 'node:assert/strict'
import {reportData,csvCell,recordsCsv,rentalsCsv,receiptHtml} from '../../src/lib/financialRecords.js'
const id='12345678-1234-1234-1234-123456789abc'
const rental={booking_id:id,title:'=1+1',status:'accepted',start_date:'2028-01-01',end_date:'2028-01-02',price:100,price_period:'day',deposit:50}
const record={reference:'ER-P-I-'+id,booking_id:id,title:'<script>alert(1)</script>',event_type:'payment',kind:'rental',installment_no:1,amount_centavos:10025,recorded_at:'2028-01-01T01:00:00Z'}
const data={rentals:[rental],records:[record]}
test('stable distinct payment and refund references preserve original amount',()=>{
 const refund={...record,reference:'ER-R-I-'+id,event_type:'refund'}
 assert.equal(reportData({...data,records:[record,refund]}).records.length,2)
 assert.throws(()=>reportData({...data,records:[record,record]}))
})
test('reject malformed, unrelated or mismatched receipts',()=>{
 for(const row of [{...record,amount_centavos:0.5},{...record,booking_id:'22345678-1234-1234-1234-123456789abc'},{...record,event_type:'refund'},{...record,recorded_at:'invalid'}])assert.throws(()=>reportData({...data,records:[row]}))
})
test('CSV escapes formulas, quotes, line breaks and whitespace-prefixed formulas',()=>{
 for(const input of ['=1+1',' +SUM(A1)','\t@cmd','-2'])assert.ok(csvCell(input).startsWith('"\''))
 assert.equal(csvCell('a"b'),'"a""b"')
 assert.equal(csvCell('a\nb'),'"a\nb"')
})
test('CSV contains exact peso amount and simulation label',()=>{
 const csv=recordsCsv(data)
 assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"100.25"'));assert.ok(csv.includes('"SIMULATED"'))
 assert.ok(rentalsCsv(data).includes('"\'=1+1"'))
})
test('printable receipt escapes listing text and is explicitly simulated',()=>{
 const html=receiptHtml(record)
 assert.ok(html.includes('SIMULATION ONLY'));assert.ok(html.includes('PHP 100.25'))
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'))
 assert.ok(html.includes(record.reference))
})
