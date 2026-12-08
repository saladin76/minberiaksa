// The real donor page and donor dialog against local HTTP fixtures: no production records, no sends.
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
const require=createRequire(import.meta.url), output=path.resolve(process.env.CONTENT_EDITOR_ARTIFACTS||'.artifacts/donor-file');await mkdir(output,{recursive:true});
const marker=(name,props='')=>`import React from 'react';export function ${name}(p){return p.open===false?null:<div data-stub='${name}' ${props}/>}export default ${name};`;
const mocks={
 'next/link':`import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`,
 'next/navigation':`import {useSyncExternalStore} from 'react';const sub=fn=>{addEventListener('fixture-nav',fn);return()=>removeEventListener('fixture-nav',fn)};export function useSearchParams(){const s=useSyncExternalStore(sub,()=>location.search);return new URLSearchParams(s)}export function usePathname(){return location.pathname}export function useRouter(){return {replace(u){history.replaceState(null,'',u);dispatchEvent(new Event('fixture-nav'))},push(u){window.fixturePushed=u}}}`,
 'next-auth/react':`export function useSession(){const role=new URLSearchParams(location.search).get('role')||'ADMIN';return {data:{user:{id:'e'.repeat(24),name:'Fixture Staff',role,dashboardPermissions:role==='ADMIN'?[]:['donors']}}}}`,
 '@/context/CurrencyContext':`export function useCurrency(){return {convertToCurrency:n=>({convertedValue:n,currency:'USD'})}}`,
 '@/context/ViewUserProfileContext':`export function useViewUserProfile(){return {openUserProfile:()=>{},openUserProfileCard:()=>{}}}`,
 '@/components/dashboard/SendTemplateDialog':marker('SendTemplateDialog'),
 '@/components/dashboard/SmartWhatsappDialog':marker('SmartWhatsappDialog'),
 '@/components/dashboard/DonorProfileEditor':marker('DonorProfileEditor'),
 '@/components/dashboard/DonorAttributionJourney':marker('DonorAttributionJourney'),
 '@/components/dashboard/SubscriptionRequestsPanel':marker('SubscriptionRequestsPanel'),
};
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{DonorFilePage}from'./components/dashboard/donor-file/DonorFilePage';import{ViewUserProfileProvider,useViewUserProfile}from'./context/ViewUserProfileContext';import{setDashLocale}from'./lib/dashboard/i18n';const params=new URLSearchParams(location.search);setDashLocale(params.get('lang')||'ar');const id=params.get('id')||'${'b'.repeat(24)}';function Opener(){const {openUserProfile}=useViewUserProfile();return <button type='button' id='open' onClick={()=>void openUserProfile(id)}>open</button>}createRoot(document.getElementById('root')).render(params.get('surface')==='dialog'?<ViewUserProfileProvider><Opener/></ViewUserProfileProvider>:<DonorFilePage userId={id}/>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outfile:'fixture.js',format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent',plugins:[{name:'boundaries',setup(builder){builder.onResolve({filter:/.*/},args=>args.path in mocks?{path:args.path,namespace:'mock'}:null);builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
const css=(await postcss([tailwindcss({...require('../tailwind.config.ts').default,content:['components/dashboard/donor-file/*.{ts,tsx}','components/dashboard/UserDonationsTable.tsx','components/dashboard/ViewUserProfileDialog.tsx','components/dashboard/DonorContactStatus.tsx','components/dashboard/DonorAccountInvitation.tsx','components/dashboard/DonorCommunicationHistory.tsx','components/dashboard/DonationFinancialStatus.tsx','components/dashboard/EmptyState.tsx','components/ui/*.tsx']})]).process('@tailwind base;@tailwind components;@tailwind utilities;',{from:undefined})).css;

const donor='b'.repeat(24), hex=n=>n.toString(16).padStart(24,'0');
const user={id:donor,name:'Fixture Donor',email:'donor@example.test',phone:'+905551112233',image:null,role:'DONOR',preferredLang:'ar',country:null,countryCode:'TR',countryName:null,region:'Istanbul',city:'Fatih',gender:'male',birthdate:'1990-01-05',createdAt:'2026-01-02T10:00:00Z',updatedAt:'2026-12-01T10:00:00Z',accountStatus:'MEMBER',totalDonationsCount:58,totalDonatedAmount:4321,totalDonatedAmountUSD:4321,firstDonationAt:'2026-01-03T10:00:00Z',lastDonationAt:'2026-12-07T13:52:00Z',badgeIds:[],clarityId:null,donations:[]};
const plan={id:hex(1),kind:'RECURRING',status:'ACTIVE',lifecycle:'ACTIVE',activated:true,frequency:'MONTHLY',amount:20,currency:'USD',provider:'ALBARAKA',lastBillingDate:'2026-11-03T10:00:00Z',nextBillingDate:'2026-12-03T10:00:00Z',lastChargeError:null,projects:['Project A']};
const subscriptions=[plan,{...plan,id:hex(2),lifecycle:'PAYMENT_FAILED',frequency:'DAILY',lastChargeError:'Issuer declined renewal'},{...plan,id:hex(3),kind:'RAMADAN',frequency:'MONTHLY',amount:2,projects:['Ramadan Project']}];
const base={outcome:'SUCCESS',subscriptionId:null,frequency:null,amount:10,amountUSD:10,currency:'USD',paymentMethod:'CARD',paidAt:'2026-11-03T10:00:00Z',createdAt:'2026-11-03T09:00:00Z',campaigns:[{id:'p',title:'Project A'}],categories:[],referral:null,certificates:[],ramadan:false,waqf:[]};
const rows=[
 {...base,id:hex(100),amount:1500,amountUSD:1500,campaigns:[],waqf:[{unit:'METER',count:3}],certificates:[{id:hex(900),serial:'MIA-WQF-M-000001',type:'METER',count:3,dedicatedTo:'For my family'},{id:hex(901),serial:'MIA-THX-2026-000001',type:'THANKS',count:1,dedicatedTo:null}],paidAt:'2026-12-07T13:52:00Z',
  deliveries:[{id:'d1',channel:'EMAIL',status:'OPENED',state:'arrived',event:'DONATION_PAID',templateName:'receipt',at:'2026-12-07T13:53:00Z',error:null,reason:null},{id:'d2',channel:'WHATSAPP',status:'FAILED',state:'failed',event:'DONATION_PAID',templateName:'thanks',at:'2026-12-07T13:53:10Z',error:'Meta 131049',reason:'marketingLimit'}]},
 {...base,id:hex(101),outcome:'FAILED',paidAt:null,failure:{key:'insufficientFunds',code:'51',message:'Fixture limit yetersiz'},recoveredLater:false,deliveries:[]},
 {...base,id:hex(102),subscriptionId:hex(3),ramadan:true,frequency:'MONTHLY',amount:2,amountUSD:2,campaigns:[{id:'r',title:'Ramadan Project'}],deliveries:[]},
 {...base,id:hex(103),subscriptionId:hex(3),ramadan:true,frequency:'MONTHLY',amount:2,amountUSD:2,campaigns:[{id:'r',title:'Ramadan Project'}],deliveries:[]},
 ...Array.from({length:8},(_,i)=>({...base,id:hex(200+i),subscriptionId:hex(1),frequency:'MONTHLY',amount:20,amountUSD:20,deliveries:[]})),
 ...Array.from({length:48},(_,i)=>({...base,id:hex(300+i),campaigns:[{id:'b',title:i%3?'Project A':'Project B'}],deliveries:[]})),
];
const contact={doNotContact:false,whatsapp:{recent:{state:'blocked',arrived:0,failed:6,skipped:3,reason:'marketingLimit'},hasPhone:true,stopped:false,at:null,undeliverable:0},email:{recent:{state:'ok',arrived:3,failed:0,skipped:0,reason:null},hasEmail:true,suppressed:null,optedOut:false}};
const history=[{id:'m1',source:'delivery',channel:'WHATSAPP',status:'FAILED',templateName:'thanks',renderedSubject:null,errorMessage:'Meta 131049 · not delivered to maintain healthy ecosystem',providerMessageId:null,createdAt:'2026-12-07T13:53:10Z',sentAt:null,deliveredAt:null,readAt:null,openedAt:null,clickedAt:null},{id:'m2',source:'delivery',channel:'EMAIL',status:'OPENED',templateName:'receipt',renderedSubject:'Receipt',errorMessage:null,providerMessageId:null,createdAt:'2026-12-07T13:53:00Z',sentAt:'2026-12-07T13:53:00Z',deliveredAt:'2026-12-07T13:53:05Z',readAt:null,openedAt:'2026-12-07T14:00:00Z',clickedAt:null}];
let notes=[], failOnce=true; const requests=[], errors=[];
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture'),json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
 if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css);}
 if(url.pathname.startsWith('/api/')){
  let body=null;if(req.method==='POST'){let text='';for await(const chunk of req)text+=chunk;body=JSON.parse(text);}
  requests.push({path:url.pathname,query:url.search,method:req.method,body});
  const m=url.pathname.match(/^\/api\/users\/([^/]+)(\/.*)?$/);
  if(m&&!m[2]){
   assert.equal(req.method,'GET');assert.equal(url.searchParams.get('summary'),'1','the file asks for the light answer');
   if(m[1]==='denied')return json({error:'Forbidden'},403); if(m[1]==='missing')return json({error:'User not found'},404);
   if(m[1]==='broken'&&failOnce){failOnce=false;return json({error:'x'},500);}
   return json({user:{...user,id:m[1]}});
  }
  if(m&&m[2]==='/donations'){assert.equal(req.method,'GET');return json({rows:url.searchParams.get('deliveries')==='1'?rows:rows.map(r=>Object.fromEntries(Object.entries(r).filter(([key])=>key!=='deliveries'))),subscriptions,totals:{count:rows.length,successCount:59,successAmountUSD:4321}});}
  if(m&&m[2]==='/contact-status')return json(contact);
  if(m&&m[2]==='/account-invitation')return json({invitation:null,delivery:null,member:true});
  if(url.pathname==='/api/admin/badges')return json({badges:[]});
  if(url.pathname===`/api/dashboard/donors/${donor}/communication`)return json(url.searchParams.get('messageId')?{item:{renderedBody:'Body',renderedSubject:null,channel:'WHATSAPP'}}:{donor:{name:user.name,email:user.email},items:history,next:null});
  if(url.pathname===`/api/dashboard/donors/${donor}/notes`){
   if(req.method==='GET')return json({notes,activity:[{id:'a1',createdAt:'2026-12-01T10:00:00Z',actorName:'Admin',action:'DONOR_PROFILE_UPDATE',messageAr:'تم تحديث بيانات المتبرع',messageEn:'Donor profile updated'}]});
   if(req.method==='POST'){assert.equal(typeof body.body,'string');const note={id:hex(700+notes.length),authorId:'e'.repeat(24),authorName:'Fixture Staff',body:body.body,createdAt:'2026-12-08T17:00:00Z',canDelete:true};notes=[note,...notes];return json({note});}
   if(req.method==='DELETE'){notes=notes.filter(n=>n.id!==url.searchParams.get('noteId'));return json({ok:true});}
  }
  return json({error:'unexpected '+url.pathname},500);
 }
 const lang=url.searchParams.get('lang')||'ar';res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html lang='${lang}' dir='${lang==='ar'?'rtl':'ltr'}'><head><meta name='viewport' content='width=device-width,initial-scale=1'><link rel='stylesheet' href='/style.css'></head><body style='margin:0;font-family:Arial'><div id='root'></div><script src='/fixture.js'></script></body></html>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
const catalog={en:require('../lib/dashboard/i18n/catalog/en.json'),tr:require('../lib/dashboard/i18n/catalog/tr.json')},ui=(lang,text,params=[])=>(catalog[lang]?.[text]||text).replace(/\{(\d+)\}/g,(_,i)=>String(params[Number(i)]??''));
let checks=0;const external=new Set();
const fits=async(page,what)=>{const v=await page.evaluate(()=>({w:innerWidth,s:document.documentElement.scrollWidth,out:[...document.querySelectorAll('button,a,[data-stat]')].filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&!n.closest('.overflow-x-auto,.overflow-auto,.hidden')&&(r.right>innerWidth+1||r.left<-1)}).slice(0,5).map(n=>n.textContent.trim().slice(0,30))}));assert.ok(v.s<=v.w+1&&v.out.length===0,what+' '+JSON.stringify(v));checks++;};
try{
 for(const lang of ['ar','en','tr'])for(const width of [375,1280]){
  const phone=width<640, rowsSel=phone?'[data-donation-cards] > li':'tbody tr';
  const page=await browser.newPage({viewport:{width,height:900}});page.on('pageerror',error=>errors.push(error.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});await page.route(url=>!String(url).startsWith(origin),route=>{external.add(new URL(route.request().url()).hostname);return route.abort();});
  requests.length=0;notes=[];
  await page.goto(`${origin}/dashboard/users/donors/${donor}?lang=${lang}`);
  // Header and summary.
  await expect(page.locator('[data-donor-header]').getByRole('heading',{name:'Fixture Donor'})).toBeVisible();
  await expect(page.locator('[data-donor-header]').getByText('+905551112233',{exact:true})).toBeVisible();
  await expect(page.locator('[data-account-status]')).toHaveText(ui(lang,'عضو مسجّل'));checks+=3;
  const summary=page.locator('[data-panel="summary"]');
  await expect(summary.getByText('$4,321',{exact:true})).toBeVisible();
  await expect(summary.getByText(ui(lang,'ومحاولات فاشلة: {0}',[1]),{exact:true})).toBeVisible();
  await expect(summary.getByText(ui(lang,'متعثرة: {0}',[1]),{exact:true})).toBeVisible();
  await expect(summary.getByText(ui(lang,'منفصلة عن الاشتراكات الدورية'),{exact:true})).toBeVisible();
  await expect(summary.getByText(/07 Dec 2026/).first()).toBeVisible();checks+=5;
  // The Ramadan schedule is not counted among the recurring plans: one active recurring plan, not two.
  await expect(summary.locator('[data-stat]').filter({hasText:ui(lang,'الاشتراكات الدورية النشطة')}).locator('p').nth(1)).toHaveText('1');checks++;
  // Contact status tells the truth about a number whose recent messages all failed.
  const status=summary.locator('[data-contact-status]');
  await expect(status.getByText(ui(lang,'آخر الرسائل لم تصل ({0})',[6])+' — '+ui(lang,'واتساب حدّ من الرسائل التسويقية لهذا الرقم'),{exact:false})).toBeVisible();
  await expect(status.getByText('✓ '+ui(lang,'يستقبل'),{exact:true})).toHaveCount(1);checks+=2;
  await expect(summary.locator('[data-top-projects] li').first()).toContainText('Project A');checks++;
  assert.equal(requests.filter(r=>/\/donations$/.test(r.path)).length,1,'rows are fetched once');assert.equal(requests.find(r=>/\/donations$/.test(r.path)).query,'?deliveries=1');checks+=2;
  await fits(page,`${lang} ${width} summary`);
  await page.screenshot({path:path.join(output,`${lang}-${width}-summary.png`),fullPage:true});
  // Donations: pages of 25, phone cards, Ramadan apart, waqf named, documents and messages under the row.
  await page.locator('[data-tab="donations"]').click();
  await expect(page.locator(rowsSel)).toHaveCount(25);
  await expect(page.locator('[data-donations-pager]')).toContainText('1 / 3');checks+=2;
  const first=page.locator(rowsSel).first();
  await expect(first).toContainText(ui(lang,'وقف · {0} متر',[3]));await expect(first).toContainText('MIA-WQF-M-000001');checks+=2;
  await first.getByRole('button',{name:ui(lang,'المستندات والرسائل')}).click();
  const detail=page.locator(`[data-donation-detail="${hex(100)}"]`).filter({visible:true});
  await expect(detail.locator('[data-open-receipt]')).toHaveAttribute('href',`/api/receipts/${hex(100)}`);
  await expect(detail.locator('[data-open-donation]')).toHaveAttribute('href',`/dashboard?donationId=${hex(100)}`);
  await expect(detail.locator('[data-open-certificate]')).toHaveCount(2);
  await expect(detail.locator('[data-open-certificate]').first()).toHaveAttribute('href',`/api/certificates/issued/${hex(900)}/preview`);
  await expect(detail.locator('[data-deliveries] li')).toHaveCount(2);
  await expect(detail.getByText(ui(lang,'وصلت')+' · '+ui(lang,'فُتحت'),{exact:true})).toBeVisible();
  await expect(detail.getByText(ui(lang,'لم تصل'),{exact:true})).toBeVisible();
  await expect(detail.getByText(ui(lang,'واتساب حدّ من الرسائل التسويقية لهذا الرقم'),{exact:true})).toBeVisible();
  await expect(detail.getByText(ui(lang,'إشعار نجاح التبرع'),{exact:true})).toHaveCount(2);checks+=9;
  await fits(page,`${lang} ${width} donations open row`);
  await page.screenshot({path:path.join(output,`${lang}-${width}-donations.png`),fullPage:true});
  await page.locator('[data-donations-pager]').getByRole('button',{name:ui(lang,'التالي'),exact:true}).click();
  await expect(page.locator('[data-donations-pager]')).toContainText('2 / 3');await expect(page.locator(rowsSel)).toHaveCount(25);checks+=2;
  await page.getByRole('button',{name:ui(lang,'رمضان'),exact:true}).click();
  await expect(page.locator(rowsSel)).toHaveCount(2);await expect(page.locator(rowsSel).first()).toContainText(ui(lang,'جدولة رمضان'));await expect(page.locator('[data-donations-pager]')).toHaveCount(0);checks+=3;
  await page.getByRole('button',{name:ui(lang,'دوري'),exact:true}).click();await expect(page.locator(rowsSel)).toHaveCount(8);checks++;
  await page.getByRole('button',{name:ui(lang,'كل التبرعات'),exact:true}).click();
  await page.getByRole('button',{name:ui(lang,'الناجحة')+' (59)',exact:true}).click();await expect(page.locator('[data-donations-pager]')).toContainText('1 / 3');checks++;
  // Plans: the Ramadan schedule sits apart from the recurring plans, each with its way to management.
  await page.locator('[data-tab="plans"]').click();
  const recurring=page.getByRole('region',{name:ui(lang,'الاشتراكات الدورية'),exact:true});
  await expect(recurring.locator('[data-plan]')).toHaveCount(2);await expect(recurring).not.toContainText('Ramadan Project');
  const ramadan=page.locator('[data-ramadan-schedules]');
  await expect(ramadan.locator('[data-plan]')).toHaveCount(1);await expect(ramadan).toContainText('Ramadan Project');
  await expect(recurring.locator('[data-manage-plan]').first()).toHaveAttribute('href',`/dashboard/monthly?userId=${donor}&subscriptionId=${hex(1)}`);
  await expect(page.locator('[data-donor-requests] [data-stub="SubscriptionRequestsPanel"]')).toHaveCount(1);
  await expect(page.locator(rowsSel)).toHaveCount(0);checks+=7;
  assert.ok(new URL(page.url()).searchParams.get('tab')==='plans');checks++;
  await fits(page,`${lang} ${width} plans`);
  await page.screenshot({path:path.join(output,`${lang}-${width}-plans.png`),fullPage:true});
  // Contact: states in words, causes named.
  await page.locator('[data-tab="contact"]').click();
  const log=page.locator('[data-communication-history]');
  await expect(log.locator('[data-message-state="failed"]')).toHaveText(ui(lang,'لم تصل'));
  await expect(log.locator('[data-message-state="arrived"]')).toHaveText(ui(lang,'وصلت')+' · '+ui(lang,'فُتحت'));
  await expect(log.getByText(ui(lang,'واتساب حدّ من الرسائل التسويقية لهذا الرقم'),{exact:true})).toBeVisible();
  await expect(log.getByRole('heading',{level:1})).toHaveCount(0);checks+=4;
  await fits(page,`${lang} ${width} contact`);
  // Notes: written, listed, removed; the file log beside them.
  await page.locator('[data-tab="notes"]').click();
  await expect(page.locator('[data-no-notes]')).toBeVisible();await expect(page.locator('[data-activity]')).toHaveCount(1);
  await expect(page.locator('[data-activity]')).toContainText(lang==='ar'?'تم تحديث بيانات المتبرع':'Donor profile updated');
  await expect(page.locator('[data-add-note]')).toBeDisabled();
  await page.getByLabel(ui(lang,'ملاحظة جديدة'),{exact:true}).fill('  Called, prefers evenings.  ');
  await page.locator('[data-add-note]').click();
  await expect(page.locator('[data-note]')).toHaveCount(1);await expect(page.locator('[data-note]')).toContainText('Called, prefers evenings.');
  assert.deepEqual(requests.filter(r=>r.method==='POST').map(r=>r.body),[{body:'Called, prefers evenings.'}]);
  await page.locator('[data-remove-note]').click();await expect(page.locator('[data-note]')).toHaveCount(0);
  assert.equal(requests.filter(r=>r.method==='DELETE').length,1);checks+=8;
  await fits(page,`${lang} ${width} notes`);
  await page.screenshot({path:path.join(output,`${lang}-${width}-notes.png`),fullPage:true});
  // Refusal, absence and a failed load each say what happened; a failed load can be retried in place.
  await page.goto(`${origin}/dashboard/users/donors/denied?lang=${lang}&id=denied`);await expect(page.getByRole('alert')).toHaveText(ui(lang,'لا تملك صلاحية فتح هذا الملف.'));
  await page.goto(`${origin}/dashboard/users/donors/missing?lang=${lang}&id=missing`);await expect(page.getByRole('alert')).toHaveText(ui(lang,'لا يوجد متبرع بهذا المعرّف.'));
  failOnce=true;await page.goto(`${origin}/dashboard/users/donors/broken?lang=${lang}&id=broken`);
  await page.getByRole('alert').getByRole('button',{name:ui(lang,'إعادة المحاولة'),exact:true}).click();await expect(page.locator('[data-donor-file="ready"]')).toBeVisible();checks+=3;
  // A staff member without the messages permission sees the file but not the message log or send buttons.
  await page.goto(`${origin}/dashboard/users/donors/${donor}?lang=${lang}&role=STAFF&tab=contact`);
  await expect(page.locator('[data-panel="contact"]')).toHaveText(ui(lang,'سجل الرسائل يظهر لمن يملك صلاحية الرسائل.'));
  await expect(page.locator('[data-donor-actions] button, [data-donor-actions] a')).toHaveCount(0);
  assert.equal(requests.filter(r=>/communication$/.test(r.path)&&r===requests.at(-1)).length,0);checks+=2;
  // The dialog: quick look, Ramadan apart there too, a way to the full page, and every footer button reachable.
  await page.goto(`${origin}/?surface=dialog&lang=${lang}`);await page.locator('#open').waitFor();await page.waitForLoadState('networkidle');requests.length=0;await page.locator('#open').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.locator('[data-open-full-file]')).toHaveAttribute('href',`/dashboard/users/donors/${donor}`);
  await expect(dialog.locator('[data-ramadan-schedules] [data-plan]')).toHaveCount(1);
  await expect(dialog.getByRole('region',{name:ui(lang,'الاشتراكات الدورية'),exact:true}).locator('[data-plan]')).toHaveCount(2);
  await expect(dialog.getByText(/07 Dec 2026/).first()).toBeVisible();
  await expect(dialog.locator(rowsSel)).toHaveCount(25);
  assert.equal(requests.find(r=>/\/donations$/.test(r.path)).query,'','the dialog does not load the message rows');checks+=6;
  const footer=await dialog.locator('[data-open-full-file]').evaluate(n=>[...n.closest('div.shrink-0').querySelectorAll('a,button')].map(b=>{const r=b.getBoundingClientRect();return {t:b.textContent.trim(),ok:r.left>=0&&r.right<=innerWidth&&r.width>0}}));
  assert.ok(footer.length>=5&&footer.every(b=>b.ok),'every footer button is on screen '+JSON.stringify(footer));checks++;
  await page.screenshot({path:path.join(output,`${lang}-${width}-dialog.png`)});
  failOnce=true;await page.goto(`${origin}/?surface=dialog&lang=${lang}&id=broken`);await page.locator('#open').click();
  await expect(page.locator('[data-profile-error]')).toContainText(ui(lang,'تعذّر تحميل الملف. تحقق من الاتصال ثم أعد المحاولة.'));
  await page.locator('[data-profile-error]').getByRole('button',{name:ui(lang,'إعادة المحاولة'),exact:true}).click();
  await expect(page.getByRole('dialog').locator('[data-open-full-file]')).toBeVisible();checks+=2;
  await page.goto(`${origin}/?surface=dialog&lang=${lang}&id=denied`);await page.locator('#open').click();
  await expect(page.locator('[data-profile-error]')).toHaveText(ui(lang,'لا تملك صلاحية فتح هذا الملف.'));checks++;
  await page.close();
 }
 // The only thing fetched from outside is the country flag image (react-country-flag), as in the dialog before this change.
 assert.deepEqual([...external],['cdn.jsdelivr.net']);
 assert.deepEqual(errors.filter(e=>!/ERR_FAILED|Failed to load resource/.test(e)),[]);
 console.log(`Donor file page and dialog: ${checks} browser checks passed`);
} finally { await browser.close(); server.close(); }
