// Rollback-only full-schema rehearsal. No hosted URLs, credentials or writes.
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url))
const project='erental-rehearsal',container='supabase_db_'+project
const read=path=>readFileSync(join(root,path),'utf8')
function docker(args,input){
 const r=spawnSync('docker',args,{cwd:root,input,encoding:'utf8',maxBuffer:8*1024*1024,timeout:120000})
 if(r.error||r.status!==0)throw Error(r.error?.message||r.stderr||r.stdout||'Docker command failed')
 return r.stdout.trim()
}
const sql=input=>docker(['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input)
try{
 if(process.argv.length!==2)throw Error('Usage: node scripts/rehearse-self-service.mjs')
 if(!/^project_id\s*=\s*"erental-rehearsal"\s*$/m.test(read('supabase/config.toml'))||existsSync(join(root,'supabase/.temp/project-ref')))throw Error('Use only the dedicated unlinked rehearsal clone.')
 if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw Error('Unset Docker host/context overrides.')
 if(!/^(unix|npipe):\/\//.test(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])))throw Error('Refusing non-local Docker context.')
 if(docker(['inspect','--format','{{.Name}}',container])!=='/'+container)throw Error('Expected dedicated rehearsal container.')
 const versions=readdirSync(join(root,'supabase/migrations')).filter(x=>/^\d{14}_.+\.sql$/.test(x)).sort().map(x=>x.slice(0,14))
 const history=sql('SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;').split(/\r?\n/)
 if(versions.length!==30||versions.join(',')!==history.join(','))throw Error('Expected all 30 predecessor migrations, exactly matching local history. Do not repair history to bypass this check.')
 const signature='public.complete_self_service_sandbox(uuid,uuid,uuid,text)'
 if(sql("SELECT to_regprocedure('"+signature+"') IS NULL;")!=='t')throw Error('Simulator already installed; use an untouched disposable baseline.')
 const proposal=read('supabase/proposals/secure_self_service_sandbox.sql'),smoke=read('supabase/review/local_self_service_smoke.sql')
 if(!/^BEGIN;$/m.test(proposal)||!/COMMIT;\s*$/.test(proposal)||!/^BEGIN;$/m.test(smoke)||!/^ROLLBACK;$/m.test(smoke))throw Error('Unexpected transaction boundaries.')
 const body=proposal.replace(/^BEGIN;$/m,'').replace(/COMMIT;\s*$/,'')
 // A replacement callback preserves SQL dollar quotes ($$) literally.
 const combined=smoke.replace(/^BEGIN;$/m,()=> 'BEGIN;\n'+body)
 // Catch damaged delimiters in either source, before opening a transaction.
 if(combined.replaceAll('$$','').includes('$'))throw Error('Unexpected single-dollar SQL delimiter.')
 const result=sql(combined)
 console.log(result)
 if(!result.includes('LOCAL SELF-SERVICE SMOKE PASSED (SQL roles; rolled back)'))throw Error('Smoke completion marker missing.')
 if(sql("SELECT to_regprocedure('"+signature+"') IS NULL;")!=='t')throw Error('Rollback verification failed.')
 console.log('FULL SCHEMA SELF-SERVICE REHEARSAL PASSED; proposal and synthetic fixtures rolled back.')
}catch(e){console.error('REHEARSAL STOPPED: '+e.message);console.error('Do not run against hosted data or repair migration history.');process.exitCode=1}
