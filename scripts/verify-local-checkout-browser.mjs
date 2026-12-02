// Invoked only by the guarded local smoke script. No hosted credentials,
// saved browser sessions, screenshots, or traces. Vite listens on loopback only.
import {createServer} from 'vite'
import {chromium,expect} from '@playwright/test'
import assert from 'node:assert/strict'
const origin='http://localhost:5173',api='http://127.0.0.1:54321'
export async function verifyBrowserCheckout({booking,email,password,publicKey}){
 let server,browser,context,stage='local Vite server'
 const env={VITE_SUPABASE_URL:api,VITE_SUPABASE_ANON_KEY:publicKey,VITE_ERENTAL_SELF_SERVICE_SANDBOX:'true'}
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]))
 try{
  Object.assign(process.env,env)
  server=await createServer({server:{host:'localhost',port:5173,strictPort:true,open:false}})
  await server.listen()
  stage='Chromium launch'
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true})
  // Never permit this synthetic browser session to contact a hosted project.
  await context.route('**/*',route=>{
   const u=new URL(route.request().url())
   return [origin,api].includes(u.origin)?route.continue():route.abort()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  stage='real sign-in form'
  await page.goto(origin+'/login')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL(u=>u.pathname!=='/login')
  stage='rental record and agreement'
  await page.goto(origin+'/rentals/'+booking)
  const contract=page.getByRole('article',{name:'Digital agreement'})
  await expect(contract.getByRole('heading',{name:'Digital agreement'})).toBeVisible({timeout:30000})
  await expect(contract.getByText('Version 1',{exact:true})).toBeVisible()
  await expect(contract.getByText('Accepted by both parties',{exact:true})).toBeVisible()
  const schedule=page.getByRole('region',{name:'Payment schedule'})
  const deposit=schedule.getByRole('listitem').filter({has:page.getByText('Security deposit',{exact:true})})
  await expect(deposit).toHaveCount(1)
  const confirm=async (title,action)=>{
   const dialog=page.getByRole('dialog',{name:title})
   await expect(dialog).toBeVisible()
   if(title==='Confirm payment?')await expect(dialog).toContainText('No real money will be charged and no payment details are collected.')
   await dialog.getByRole('button',{name:action,exact:true}).click()
   await expect(dialog).toHaveCount(0,{timeout:30000})
  }
  stage='deposit checkout and intentional failure'
  await deposit.getByRole('button',{name:'Proceed to checkout',exact:true}).click()
  await confirm('Proceed to checkout?','Proceed to checkout')
  await deposit.getByRole('button',{name:'Simulate payment failure',exact:true}).click()
  await confirm('Simulate payment failure?','Simulate payment failure')
  await expect(deposit.getByText('Payment failed',{exact:true})).toBeVisible()
  stage='deposit retry and completion'
  await deposit.getByRole('button',{name:'Retry payment',exact:true}).click()
  await confirm('Proceed to checkout?','Proceed to checkout')
  await deposit.getByRole('button',{name:'Complete payment',exact:true}).click()
  await confirm('Confirm payment?','Complete payment')
  await expect(deposit.getByText('Held',{exact:true})).toBeVisible()
  await expect(schedule.getByText('Initial funding confirmed. Review the handover and release records below.',{exact:true})).toBeVisible()
  await expect(page.getByText('Handover evidence required',{exact:false})).toBeVisible()
  stage='receipt and download'
  const receipts=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Transaction records and receipts'})})
  await receipts.locator('summary').click()
  const depositReceipt=receipts.locator('li').filter({hasText:'Security deposit'})
  await depositReceipt.getByRole('button',{name:'View receipt',exact:true}).click()
  const receipt=page.getByRole('dialog',{name:'Transaction receipt'})
  await expect(receipt.getByText(/Simulation only/)).toBeVisible()
  const download=page.waitForEvent('download')
  await receipt.getByRole('button',{name:'Download receipt',exact:true}).click()
  const file=await download
  assert.match(file.suggestedFilename(),/^ER-SIM-FUNDING-.*\.txt$/)
  await receipt.getByRole('button',{name:'Close',exact:true}).click()
  stage='mobile viewport overflow'
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Page exceeds mobile viewport')
  console.log('PASS actual browser sign-in, failure/retry, payment, receipt download and mobile layout')
 }catch{
  // Never print locator logs or credentials supplied to the browser.
  throw Error('Browser verification failed at '+stage+'; inspect the local app and report this stage')
 }finally{
  try{await context?.close()}finally{try{await browser?.close()}finally{await server?.close()}}
  for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v
 }
}
