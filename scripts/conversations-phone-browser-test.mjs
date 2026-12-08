// The real conversations workspace on a phone and a computer, against local HTTP fixtures: nothing is sent to anyone.
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
const require=createRequire(import.meta.url), output=path.resolve(process.env.CONTENT_EDITOR_ARTIFACTS||'.artifacts/conversations-phone');await mkdir(output,{recursive:true});
const mocks={
 '@/context/ViewUserProfileContext':`export function useViewUserProfile(){return {openUserProfile:id=>{window.fixtureOpened=id}}}`,
 '../../inbox/_components/InboxAttachments':`import React from 'react';export function InboxAttachments(){return <span data-stub='attachments'/>}`,
 '../../inbox/_components/InboxMedia':`import React from 'react';export function InboxMedia(){return <span data-stub='media'/>}`,
};
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{ConversationsWorkspace}from'./app/(dashboard)/dashboard/communication/conversations/_components/ConversationsWorkspace';import{setDashLocale}from'./lib/dashboard/i18n';setDashLocale(new URLSearchParams(location.search).get('lang')||'ar');createRoot(document.getElementById('root')).render(<div className='dash-vivid'><ConversationsWorkspace currentUserId={'e'.repeat(24)}/></div>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outfile:'fixture.js',format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent',plugins:[{name:'boundaries',setup(builder){builder.onResolve({filter:/.*/},args=>args.path in mocks?{path:args.path,namespace:'mock'}:null);builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
const css=(await postcss([tailwindcss({...require('../tailwind.config.ts').default,content:['app/(dashboard)/dashboard/communication/conversations/_components/*.tsx']})]).process('@tailwind base;@tailwind components;@tailwind utilities;',{from:undefined})).css+'@media (max-width: 767px){.dash-vivid input,.dash-vivid select,.dash-vivid textarea{font-size:16px}}';

const sender='a'.repeat(24), idA=`${sender}:+962799055493`, idB=`${sender}:+905551112233`, idBroken=`${sender}:+10000000000`;
const conv=(id,name,extra={})=>({id,phone:id.split(':')[1],name,language:'ar',assigneeId:null,assigneeName:null,status:'OPEN',unreadCount:0,lastMessageAt:'2026-12-08T14:55:00Z',lastPreview:'preview',lastDirection:'out',windowExpiresAt:null,...extra});
const conversations=[conv(idA,'Nabil Fixture'),conv(idB,'Second Fixture'),conv(idBroken,'Broken Fixture')];
const hex=n=>n.toString(16).padStart(24,'0');
const timeline=[
 {id:`delivery:${hex(1)}`,kind:'outbound',at:'2026-12-08T12:27:00Z',status:'READ',text:'⚠️ *لم تكتمل عملية تبرعك*\n\nالسلام عليكم _نبيل_ ~خطأ~\n\nإعادة محاولة التبرع:\nhttps://minberiaksa.org/ar/donation-failed.',sender:{kind:'auto',name:null},error:null,canRetry:false,
  whatsappPreview:{header:{type:'text',text:'Template header'},body:'x',footerText:'Template footer',buttons:[{type:'URL',text:'Open site',url:'https://minberiaksa.org/ar',index:0},{type:'QUICK_REPLY',text:'Stop',index:1}],providerTemplateName:'t',languageCode:'ar'}},
 {id:`event:${hex(2)}`,kind:'inbound',at:'2026-12-08T12:48:00Z',status:null,text:'تم المحاولة اكثر من مرة 2*3*4 see http://example.test/a?b=1'},
 {id:`delivery:${hex(3)}`,kind:'outbound',at:'2026-12-08T14:54:00Z',status:'DELIVERED',text:'لا يوجد للأسف',sender:{kind:'staff',name:'Staff Fixture'},error:null,canRetry:false},
 {id:`delivery:${hex(4)}`,kind:'outbound',at:'2026-12-08T14:55:00Z',status:'FAILED',text:'Marketing note',sender:{kind:'campaign',name:null},error:'Meta 131049 · not delivered to maintain healthy ecosystem engagement',canRetry:true},
 {id:`delivery:${hex(5)}`,kind:'outbound',at:'2026-12-08T14:56:00Z',status:'SKIPPED',text:'Skipped note',sender:{kind:'auto',name:null},error:'WHATSAPP_MARKETING_COOLDOWN',canRetry:false},
 {id:`event:${hex(6)}`,kind:'outbound',at:'2026-12-08T14:57:00Z',status:'SENT',text:'Typed on the phone',sender:{kind:'app',name:null}},
];
const requests=[], errors=[]; let retryOk=true, brokenFails=true;
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture'),json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
 if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css);}
 const base='/api/dashboard/communication/inbox';
 if(url.pathname.startsWith(base)){
  let body=null;if(req.method!=='GET'){let text='';for await(const chunk of req)text+=chunk;body=text?JSON.parse(text):null;}
  const rest=decodeURIComponent(url.pathname.slice(base.length));
  requests.push({path:rest,method:req.method,body});
  if(rest==='/conversations/staff')return json({staff:[{id:'e'.repeat(24),name:'Me Fixture'}]});
  if(rest==='/conversations')return req.method==='GET'?json({conversations,counts:{all:0,mine:0,ar:0,tr:0,fr:0,en:0},senderId:sender}):json({ok:true});
  if(rest==='/quick-replies')return json({replies:[]});
  if(rest==='/templates')return json({templates:[]});
  if(rest===`/${idBroken}`)return brokenFails?json({error:'INBOX_UNAVAILABLE'},503):json({ok:true,conversation:{id:idBroken,phone:'+10000000000',timeline:[],donor:null,hasMore:false,oldestAt:null},replyWindow:{open:true,remainingMs:3_600_000}});
  if(rest===`/${idA}`||rest===`/${idB}`){
   if(req.method==='GET')return json({ok:true,conversation:{id:rest.slice(1),phone:rest.split(':')[1],timeline:rest===`/${idA}`?timeline:[],donor:{userId:'b'.repeat(24),name:'Nabil',doNotContact:false},hasMore:false,oldestAt:null},replyWindow:{open:true,remainingMs:19*3_600_000+9*60_000}});
   if(body.action==='retry'){assert.equal(body.itemId,`delivery:${hex(4)}`);return retryOk?json({ok:true,newDeliveryId:hex(9)}):json({error:'CONSENT_BLOCKED',message:'Blocked fixture'},409);}
   if(body.action==='reply')return json({ok:true});
  }
  return json({error:'unexpected '+rest},500);
 }
 const lang=url.searchParams.get('lang')||'ar';res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html lang='${lang}' dir='rtl'><head><meta name='viewport' content='width=device-width,initial-scale=1'><link rel='stylesheet' href='/style.css'></head><body style='margin:0;font-family:Arial'><div id='root'></div><script src='/fixture.js'></script></body></html>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
const catalog={en:require('../lib/dashboard/i18n/catalog/en.json'),tr:require('../lib/dashboard/i18n/catalog/tr.json')},ui=(lang,text)=>catalog[lang]?.[text]||text;
let checks=0;
try{
 for(const lang of ['ar','en','tr'])for(const phone of [true,false]){
  const context=await browser.newContext({viewport:phone?{width:375,height:812}:{width:1280,height:800},hasTouch:phone,isMobile:phone});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>assert.ok(request.url().startsWith(origin),'No external requests'));
  const dialogs=[];let accept=true;page.on('dialog',d=>{dialogs.push(d.message());return accept?d.accept():d.dismiss();});
  requests.length=0;retryOk=true;brokenFails=true;
  await page.goto(`${origin}/?lang=${lang}`);
  await page.getByRole('button',{name:/Nabil Fixture/}).click();
  const messages=page.locator('[data-messages]');
  await expect(messages.locator('[data-bubble]')).toHaveCount(6);checks++;
  // Text reads as the donor sees it: bold, italic, strike, and links that open; arithmetic is not mistaken for bold.
  const first=messages.locator('[data-bubble]').first();
  await expect(first.locator('b').filter({hasText:'لم تكتمل عملية تبرعك'})).toHaveCount(1);await expect(first.locator('i')).toHaveText('نبيل');await expect(first.locator('s')).toHaveText('خطأ');
  await expect(first.locator('[data-rich-text]')).not.toContainText('*');
  await expect(first.locator('[data-rich-text] a')).toHaveAttribute('href','https://minberiaksa.org/ar/donation-failed');
  await expect(first.locator('[data-rich-text] a')).toHaveAttribute('target','_blank');await expect(first.locator('[data-rich-text] a')).toHaveAttribute('rel','noopener noreferrer');
  const second=messages.locator('[data-bubble]').nth(1);
  await expect(second.locator('[data-rich-text]')).toContainText('2*3*4');await expect(second.locator('b')).toHaveCount(0);
  await expect(second.locator('a')).toHaveAttribute('href','http://example.test/a?b=1');checks+=9;
  // The template's header, footer and buttons are shown, a URL button opens its address.
  await expect(first.locator('[data-template-header]')).toHaveText('Template header');await expect(first).toContainText('Template footer');
  await expect(first.locator('[data-template-buttons] a')).toHaveAttribute('href','https://minberiaksa.org/ar');await expect(first.locator('[data-template-buttons] > *')).toHaveCount(2);checks+=4;
  // Who sent each outgoing message.
  await expect(first.locator('[data-sender="auto"]')).toHaveText(ui(lang,'رسالة آلية'));
  await expect(messages.locator('[data-sender="staff"]')).toHaveText('Staff Fixture');
  await expect(messages.locator('[data-sender="campaign"]')).toHaveText(ui(lang,'حملة'));
  await expect(messages.locator('[data-sender="app"]')).toHaveText(ui(lang,'من تطبيق واتساب'));
  await expect(second.locator('[data-sender]')).toHaveCount(0);checks+=5;
  // A message that did not go out says so and why; only the failed original offers another send.
  const failures=messages.locator('[data-send-failure]');await expect(failures).toHaveCount(2);
  await expect(failures.first()).toContainText(ui(lang,'لم تصل')+': '+ui(lang,'واتساب حدّ من الرسائل التسويقية لهذا الرقم'));
  await expect(failures.nth(1)).toContainText(ui(lang,'لم تُرسل')+': '+ui(lang,'فترة تهدئة بين الرسائل التسويقية'));
  await expect(messages.locator('[data-retry]')).toHaveCount(1);checks+=4;
  accept=false;await messages.locator('[data-retry]').click();assert.equal(requests.filter(r=>r.body?.action==='retry').length,0,'a dismissed confirmation sends nothing');
  assert.equal(dialogs.at(-1),ui(lang,'إعادة إرسال هذه الرسالة إلى المتبرع الآن؟'));
  accept=true;await messages.locator('[data-retry]').click();await expect(page.getByRole('status')).toContainText(ui(lang,'أُعيد إرسال الرسالة؛ تابع حالتها هنا.'));
  assert.deepEqual(requests.filter(r=>r.body?.action==='retry').map(r=>[r.path,r.body.itemId]),[[`/${idA}`,`delivery:${hex(4)}`]]);
  await page.getByRole('status').getByRole('button',{name:ui(lang,'إغلاق')}).click();await expect(page.getByRole('status')).toHaveCount(0);
  retryOk=false;await messages.locator('[data-retry]').click();await expect(page.getByRole('status')).toContainText(ui(lang,'لم تُرسل الرسالة')+': Blocked fixture');checks+=6;
  // The text box grows with what is typed and then scrolls; on a phone Enter makes a new line, on a computer it sends.
  const box=page.locator('[data-draft]');const h0=await box.evaluate(n=>n.getBoundingClientRect().height);
  await box.fill('one\ntwo\nthree');const h3=await box.evaluate(n=>n.getBoundingClientRect().height);
  assert.ok(h3>=h0+30,`grows with three lines: ${h0} -> ${h3}`);assert.equal(await box.evaluate(n=>n.scrollHeight<=n.clientHeight+1),true,'three lines are all visible');
  await box.fill(Array.from({length:12},(_,i)=>'line '+i).join('\n'));const h12=await box.evaluate(n=>n.getBoundingClientRect().height);assert.ok(h12<=130&&h12>=h3,'stops growing at about five lines: '+h12);
  await box.fill('');assert.ok(Math.abs(await box.evaluate(n=>n.getBoundingClientRect().height)-h0)<=1,'shrinks back when emptied');checks+=4;
  const replies=()=>requests.filter(r=>r.body?.action==='reply').length;
  await box.fill('draft text');await box.press('Enter');
  if(phone){assert.equal(replies(),0);assert.equal(await box.inputValue(),'draft text\n');}else{await expect(box).toHaveValue('');assert.equal(replies(),1);await box.fill('draft text\n');}checks++;
  // A draft survives leaving the conversation and a change of filter; another conversation has its own.
  if(phone)await page.getByRole('button',{name:ui(lang,'رجوع')}).click();
  await page.getByRole('button',{name:/Second Fixture/}).click();await expect(box).toHaveValue('');await box.fill('other draft');
  if(phone)await page.getByRole('button',{name:ui(lang,'رجوع')}).click();
  await page.getByRole('button',{name:/Nabil Fixture/}).click();await expect(box).toHaveValue('draft text\n');checks+=2;
  if(!phone){const before=requests.filter(r=>r.path===`/${idA}`&&r.method==='GET').length;await page.getByRole('button',{name:ui(lang,'المنتهية'),exact:true}).click();await page.waitForTimeout(600);await expect(box).toHaveValue('draft text\n');await expect(messages.locator('[data-bubble]')).toHaveCount(6);assert.ok(requests.filter(r=>r.path===`/${idA}`&&r.method==='GET').length<=before+1,'a filter change does not reload the open conversation');await page.getByRole('button',{name:ui(lang,'المفتوحة'),exact:true}).click();checks+=3;}
  // Layout on a phone: more room for messages, wide bubbles, tools in two rows, nothing off screen.
  await expect(messages.locator('[data-bubble]')).toHaveCount(6);
  if(phone){
   const m=await page.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();const tools=[...document.querySelectorAll('[data-conversation-header] select,[data-conversation-header] [data-spam]')];return {header:r('[data-conversation-header]').height,scroller:r('[data-messages]').width,bubble:Math.max(...[...document.querySelectorAll('[data-bubble]')].map(b=>b.getBoundingClientRect().width)),window:document.querySelector('[data-window]').innerText.trim(),toolsHidden:tools.every(t=>t.getBoundingClientRect().width===0),overflow:document.documentElement.scrollWidth>innerWidth+1}});
   assert.ok(m.header<=70,'compact header: '+m.header);assert.ok(m.bubble/m.scroller>=0.8,'wide bubbles: '+JSON.stringify(m));assert.equal(m.window,'⏱ 19:09');assert.ok(m.toolsHidden&&!m.overflow);checks+=4;
   await page.screenshot({path:path.join(output,`${lang}-phone-conversation.png`)});
   await page.getByRole('button',{name:ui(lang,'أدوات المحادثة')}).click();
   const t=await page.evaluate(()=>{const els=[...document.querySelectorAll('[data-conversation-header] select'),...[...document.querySelectorAll('[data-conversation-header] button')].filter(b=>b.matches('[data-spam]')||b.nextElementSibling?.matches?.('[data-spam]'))];const rows=new Set(els.map(e=>Math.round((e.getBoundingClientRect().top+e.getBoundingClientRect().height/2)/16)));return {n:els.length,tops:els.map(e=>Math.round(e.getBoundingClientRect().top)+':'+Math.round(e.getBoundingClientRect().width)),rows:rows.size,inside:els.every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth}),header:document.querySelector('[data-conversation-header]').getBoundingClientRect().height}});
   assert.equal(t.n,4);assert.ok(t.rows===2&&t.inside&&t.tops[0].split(':')[0]===t.tops[1].split(':')[0]&&t.tops.slice(2).every(x=>Number(x.split(':')[1])>=120),'tools in two rows on screen: '+JSON.stringify(t));checks+=2;
   await page.screenshot({path:path.join(output,`${lang}-phone-tools.png`)});
   await page.getByRole('button',{name:ui(lang,'رجوع')}).click();
   const chips=await page.evaluate(()=>[...document.querySelectorAll('aside .rounded-full')].filter(b=>b.tagName==='BUTTON').map(b=>b.getBoundingClientRect().height));assert.ok(chips.length===5&&chips.every(h=>h>=36),'language chips are finger-sized: '+chips);checks++;
  } else { await expect(page.locator('[data-window]')).toContainText(ui(lang,'نافذة الرد مفتوحة: متبقٍّ {0}').replace('{0}','19:09'));checks++;await page.screenshot({path:path.join(output,`${lang}-desktop-conversation.png`)}); }
  // A conversation that cannot be opened says so and can be tried again.
  await page.getByRole('button',{name:/Broken Fixture/}).click();
  await expect(page.locator('[data-detail-error]')).toContainText(ui(lang,'تعذّر فتح المحادثة. تحقق من الاتصال ثم أعد المحاولة.'));
  brokenFails=false;await page.locator('[data-detail-error]').getByRole('button',{name:ui(lang,'إعادة المحاولة'),exact:true}).click();await expect(page.locator('[data-detail-error]')).toHaveCount(0);await expect(page.locator('[data-draft]')).toBeVisible();checks+=3;
  await context.close();
 }
 assert.deepEqual(errors.filter(e=>!/Failed to load resource/.test(e)),[]);
 console.log(`Conversations on phone and computer: ${checks} browser checks passed`);
} finally { await browser.close(); server.close(); }
