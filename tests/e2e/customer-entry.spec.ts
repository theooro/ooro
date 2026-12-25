import { registerAccount } from "../platform/fixtures";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
for (const width of [360,390,412,430,768,1024,1280,1440]) test(`account choice and credentials ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});await page.goto('/signup');
 await expect(page.getByRole('heading',{level:1})).toHaveText('Who are you?');
 await page.getByRole('button',{name:/I own vehicles/}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByLabel('Your name',{exact:true}).fill('Synthetic Owner');await page.getByLabel('Your name',{exact:true}).press('Enter');
 await expect(page.getByLabel('Email',{exact:true})).toBeVisible();await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Phone',{exact:true}).fill('9876543210');await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByLabel('Password',{exact:true}).fill('synthetic password 123');await page.getByRole('button',{name:'Show',exact:true}).click();await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','text');
 await expect(page.getByText('Confirm password',{exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('synthetic password');
 await page.screenshot({path:`test-results/stage1-${width}.png`,fullPage:true});
 const results=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(results.violations).toEqual([]);
});

for(const width of [360,390,412,430,768,1024,1280,1440])for(const kind of ['brand','agency','business','network','explorer'])test(`onboarding ${kind} ${width} initial state and axe`,async({page})=>{await page.setViewportSize({width,height:900});await registerAccount(page.context(),kind.toUpperCase());await page.goto(`/onboarding/${kind}`);await expect(page.getByRole('heading',{level:1})).toBeVisible();if(kind==='network'){await expect(page.getByLabel('Number of vehicles')).toBeVisible();await expect(page.getByText('Driver',{exact:true})).toHaveCount(0);}await page.screenshot({path:`test-results/stage2-${kind}-${width}.png`,fullPage:true});expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag22aa']).analyze()).violations).toEqual([]);});

test('draft restoration, offline manual send and reduced motion',async({page,context})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:360,height:900});await registerAccount(context,'NETWORK');await page.goto('/onboarding/network');
 await page.getByLabel('Fleet or owner name',{exact:true}).fill('Synthetic Fleet');await page.getByLabel('Number of vehicles',{exact:true}).fill('2');await page.getByLabel('Main vehicle type',{exact:true}).fill('Auto');await page.reload();await expect(page.getByLabel('Fleet or owner name',{exact:true})).toHaveValue('Synthetic Fleet');
 await page.getByLabel('Main vehicle type',{exact:true}).press('Enter');await expect(page.getByLabel('Operating areas',{exact:true})).toBeVisible();await page.getByLabel('City',{exact:true}).fill('Bengaluru');await page.getByLabel('Operating areas',{exact:true}).fill('Test area');await page.getByRole('button',{name:'Continue',exact:true}).click();
 await context.setOffline(true);await page.getByRole('button',{name:'Send for review',exact:true}).click();await expect(page.getByText(/You are offline/)).toBeVisible();await context.setOffline(false);await expect(page.getByRole('button',{name:'Send for review',exact:true})).toBeEnabled();await page.screenshot({path:'test-results/stage4-offline-360.png',fullPage:true});
});

for(const kind of ['brand','agency','business','network','explorer'])test(`complete ${kind} with synthetic transport`,async({page})=>{
 let sent:Record<string,unknown>|null=null;
 await page.route(`**/api/onboarding/${kind}`,async route=>{sent=route.request().postDataJSON();await route.fulfill({json:{data:{next:'/welcome'}}});});
 await page.route('**/welcome*',route=>route.fulfill({contentType:'text/html',body:'<h1>Test transport received</h1>'}));
 await registerAccount(page.context(),kind.toUpperCase());await page.goto(`/onboarding/${kind}`);
 for(let step=0;step<4;step++){
  const send=page.getByRole('button',{name:kind==='explorer'?'Finish setup':'Send for review',exact:true});if(await send.count()){expect(sent).toBeNull();await send.click();break;}
  for(const input of await page.locator('form input:not([type=checkbox])').all()){
   const name=await input.getAttribute('name');await input.fill(name==='website'?'https://example.test':(await input.getAttribute('type'))==='number'?'2':name==='phone'?'9876543210':name?.toLowerCase().includes('email')?'synthetic@example.test':'Synthetic test');
  }
  const checkbox=page.locator('input[type=checkbox]').first();if(await checkbox.count())await checkbox.check();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
 }
 await expect.poll(()=>sent).not.toBeNull();
 if(kind==='network'){expect(sent).toMatchObject({role:'FLEET_OPERATOR',registration:'',fleetSize:'2'});}
});

test('public offline shell never caches account documents',async({page,context})=>{await page.goto('/signup');await page.evaluate(async()=>{await navigator.serviceWorker.ready;});await page.reload();await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBeTruthy();const paths=await page.evaluate(async()=>{const cache=await caches.open('ooro-public-help-v1');return (await cache.keys()).map(r=>new URL(r.url).pathname);});expect(paths.sort()).toEqual(['/offline-help.html','/ooro-mark.svg']);await context.setOffline(true);await page.goto('/welcome');await expect(page.getByRole('heading',{name:'You are offline.'})).toBeVisible();await context.setOffline(false);});
