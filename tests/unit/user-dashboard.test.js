import test from 'node:test'
import assert from 'node:assert/strict'
import {dashboardData,occupancy} from '../../src/lib/userDashboard.js'
const d={role:'owner',pending:3,current:2,confirmed:5,eligible_listings:4,occupied_listings:2,unscheduled:1,collected_centavos:10000,outstanding_centavos:5000,overdue_centavos:2000,reconcile:false,recent:[]}
test('valid owner totals and occupancy',()=>{assert.equal(dashboardData(d,'owner'),d);assert.equal(occupancy(d),50)})
test('empty inventory has no occupancy percentage',()=>assert.equal(occupancy({...d,eligible_listings:0,occupied_listings:0}),null))
test('invalid or cross-role results rejected',()=>{assert.throws(()=>dashboardData(d,'renter'));assert.throws(()=>dashboardData({...d,occupied_listings:5},'owner'));assert.throws(()=>dashboardData({...d,overdue_centavos:6000},'owner'))})
test('reconciliation withholds all financial totals',()=>{assert.doesNotThrow(()=>dashboardData({...d,reconcile:true,collected_centavos:null,outstanding_centavos:null,overdue_centavos:null},'owner'));assert.throws(()=>dashboardData({...d,reconcile:true},'owner'))})
