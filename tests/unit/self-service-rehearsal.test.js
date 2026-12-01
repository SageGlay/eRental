import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8')
test('rollback rehearsal assembles proposal without interpreting SQL dollar quotes',()=>{
 const script=read('scripts/rehearse-self-service.mjs')
 // Exercise the actual assembly expressions, not a duplicated replacement.
 const assembly=script.split(/\r?\n/).filter(line=>/^ const (body|combined)=/.test(line)).join('\n')
 assert.equal(assembly.split('\n').length,2)
 const proposal=read('supabase/proposals/secure_self_service_sandbox.sql')
 const smoke=read('supabase/review/local_self_service_smoke.sql')
 const result=Function('proposal','smoke',assembly+'\nreturn {body,combined}')(proposal,smoke)
 assert.ok(result.combined.includes(result.body))
 assert.match(result.combined,/AS \$\$\r?\nDECLARE/)
 assert.match(result.combined,/END \$\$;/)
 assert.equal(result.combined.replaceAll('$$','').includes('$'),false,'Every SQL dollar delimiter must be paired')
 assert.equal((smoke.match(/^DO \$\$ /gm)||[]).length,10)
 assert.equal((smoke.match(/^END \$\$;$/gm)||[]).length,10)
 assert.equal((result.combined.match(/^END \$\$;$/gm)||[]).length,11)
 assert.equal(result.combined.match(/^BEGIN;$/gm).length,1)
 assert.equal(result.combined.match(/^COMMIT;$/gm)?.length||0,0)
 assert.equal(result.combined.match(/^ROLLBACK;$/gm).length,1)
})
