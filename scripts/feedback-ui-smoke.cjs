/* UI smoke: ONLY a disposable local test DB already seeded with ux-anna/ux-group/ux-dm.
   Run against the locally started production server; see docs/roadmaps/PROGRESS.md. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PrismaClient } = require('@prisma/client');
const { encode } = require('next-auth/jwt');
const url = new URL(process.env.UI_TEST_BASE_URL || 'http://127.0.0.1:3348');
const db = new URL(process.env.UI_TEST_DATABASE_URL || '');
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !['127.0.0.1', 'localhost'].includes(db.hostname) || !db.pathname.endsWith('_test') || !process.env.UI_TEST_SECRET) throw Error('Use only a local disposable *_test database and local server, with UI_TEST_SECRET');
const prisma = new PrismaClient({ datasources: { db: { url: db.toString() } } });
let session, browser;
async function hit(locator) {
  await locator.waitFor({state:'visible'});
  await locator.click({trial:true, timeout:15000});
  const result = await locator.evaluate(el => { const r = el.getBoundingClientRect(); const target = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return {box:[r.x,r.y,r.width,r.height], ok:target === el || el.contains(target), target:target?.closest('button')?.getAttribute('aria-label')}; });
  assert(result.box[2] > 0 && result.box[3] > 0 && result.ok, JSON.stringify(result));
  return result;
}
async function run() {
  session = await prisma.userSession.create({data:{userId:'ux-anna',token:`ui-smoke-${crypto.randomUUID()}`,expiresAt:new Date(Date.now()+3600000)}});
  const token = await encode({secret:process.env.UI_TEST_SECRET,token:{id:'ux-anna',sid:session.id,role:'USER',username:'anna_ux',name:'Анна Смирнова',pwdAt:null,banned:false},maxAge:3600});
  browser = await chromium.launch({headless:true, ...(process.env.UI_TEST_CHROMIUM ? {executablePath:process.env.UI_TEST_CHROMIUM} : {}), args:['--no-sandbox']});
  for (const [label,width,height] of [['narrow',320,700],['mobile',390,844],['desktop',1440,900]]) {
    const mobile = label !== 'desktop';
    const context = await browser.newContext({viewport:{width,height},colorScheme:'dark',locale:'ru-RU',...(mobile?{isMobile:true,hasTouch:true}:{})});
    await context.addCookies([{name:'next-auth.session-token',value:token,domain:url.hostname,path:'/'}]);
    const page = await context.newPage();
    await page.route('**/api/feedback', route => route.fulfill({status:200,contentType:'application/json',body:'{"id":"test"}'}));
    await page.goto(new URL('/?group=ux-group&channel=ux-general',url).href,{waitUntil:'domcontentloaded'});
    const voice = page.getByRole('button',{name:'Записать голосовое сообщение'});
    await hit(voice);
    assert.equal(await page.locator('button[aria-label="Обратная связь"]:visible').count(),mobile?0:1);
    if (process.env.UI_TEST_SCREENSHOTS) await page.screenshot({path:`${process.env.UI_TEST_SCREENSHOTS}/${label}-group.png`});
    if (mobile) {
      await hit(page.getByRole('button',{name:'Открыть каналы'}));
      await page.getByRole('button',{name:'Открыть каналы'}).click();
      await page.getByRole('button',{name:'Обратная связь',exact:true}).click();
    } else await page.getByRole('button',{name:'Обратная связь',exact:true}).click();
    const dialog = page.getByRole('dialog',{name:'Обратная связь'});
    await dialog.waitFor({state:'visible'});
    if (process.env.UI_TEST_SCREENSHOTS) await page.screenshot({path:`${process.env.UI_TEST_SCREENSHOTS}/${label}-feedback.png`});
    await dialog.getByLabel('Тема').fill('Черновик');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    if (mobile) await page.getByRole('button',{name:'Обратная связь',exact:true}).click();
    else await page.getByRole('button',{name:'Обратная связь',exact:true}).click();
    assert.equal(await dialog.getByLabel('Тема').inputValue(),'Черновик');
    await dialog.getByLabel('Сообщение').fill('Проверка');
    // Approximation of a reduced visual viewport and a non-zero safe-area padding,
    // not a real OS keyboard or hardware safe area.
    if (mobile) {
      await page.setViewportSize({width,height:420});
      await page.waitForTimeout(250);
      await dialog.evaluate(el => { el.parentElement.style.paddingBottom='32px'; });
      await dialog.getByRole('button',{name:'Отправить'}).scrollIntoViewIfNeeded();
      await hit(dialog.getByRole('button',{name:'Отправить'}));
    }
    await dialog.getByRole('button',{name:'Отправить'}).click();
    await dialog.getByRole('status').waitFor();
    assert.equal(await dialog.getByLabel('Тема').inputValue(),'');
    await dialog.getByRole('button',{name:'Закрыть'}).click();
    await dialog.waitFor({state:'hidden'});
    if (mobile) {
      await page.setViewportSize({width,height});
      await page.getByRole('button',{name:'Обратная связь',exact:true}).click();
      await dialog.waitFor({state:'visible'});
      await page.goBack(); await dialog.waitFor({state:'hidden'});
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      const profile=page.getByRole('button',{name:'Профиль и разделы'}); await hit(profile); await profile.click();
      await page.getByRole('button',{name:/Обратная связь/}).waitFor({state:'visible'});
      await page.waitForTimeout(500);
      if (process.env.UI_TEST_SCREENSHOTS) await page.screenshot({path:`${process.env.UI_TEST_SCREENSHOTS}/${label}-profile.png`});
      await page.getByRole('button',{name:/Обратная связь/}).click(); await dialog.waitFor({state:'visible'});
      await page.goBack(); await dialog.waitFor({state:'hidden'});
    }
    await page.goto(new URL('/?section=dm&conv=ux-dm',url).href,{waitUntil:'domcontentloaded'});
    await hit(page.getByRole('button',{name:'Записать голосовое сообщение'}));
    console.log(`${label}: group, DM and feedback passed`);
    await context.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();if(session) await prisma.userSession.delete({where:{id:session.id}}).catch(()=>{}); await prisma.$disconnect();});
