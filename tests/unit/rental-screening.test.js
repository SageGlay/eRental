import test from 'node:test'
import assert from 'node:assert/strict'
import { buildApplicationAnswers } from '../../src/lib/rentalScreening.js'
test('no requirements preserves empty answers',()=>assert.deepEqual(buildApplicationAnswers(0,{},''),{}))
test('all enabled requirements produce normalized answers and exact terms',()=>assert.deepEqual(buildApplicationAnswers(7,{purpose:'event',people_count:'3',rules_acknowledged:true},'Return on time'),{purpose:'event',people_count:3,rules_acknowledged:true,rules_text:'Return on time'}))
test('missing or invalid answers fail',()=>{for(const [mask,draft] of [[1,{}],[1,{purpose:'fake'}],[2,{people_count:'0'}],[2,{people_count:'1.5'}],[4,{rules_acknowledged:false}],[null,{}]])assert.throws(()=>buildApplicationAnswers(mask,draft,''))})
test('disabled requirements are not persisted',()=>assert.deepEqual(buildApplicationAnswers(1,{purpose:'work',people_count:'3',rules_acknowledged:true},''),{purpose:'work'}))
