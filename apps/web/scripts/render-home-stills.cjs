// Renders the still each residence card shows: its living room at sunset, from the 3D model itself.
// Run after changing a plan or its furnishing, with the web server and the API up:
//   node scripts/render-home-stills.cjs                 every home
//   node scripts/render-home-stills.cjs west=b1 east=e1  some of them (scene id = a residence that uses it)
//   E2E_WEB_URL=http://localhost:3100 E2E_CHANNEL=chrome node scripts/render-home-stills.cjs
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const ALL = ['west=b1', 'east=e1', 'east-mid=f1', 'south-west=a1', 'south-east=g2', 'south-east-first=g1', 'north-west=c1', 'north-east=d1', 'penthouse-a=ph-a', 'penthouse-b=ph-b', 'penthouse-c=ph-c'];
const BASE = process.env.E2E_WEB_URL || 'http://localhost:3000';
const OUT = path.join(__dirname, '../public/media/twin/homes');
const ANGLE = { win32: ['--use-angle=d3d11'], darwin: ['--use-angle=gl'] }[process.platform] || [];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const homes = process.argv.length > 2 ? process.argv.slice(2) : ALL;
  const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined, args: [...ANGLE, '--ignore-gpu-blocklist'] });
  try {
    for (const home of homes) {
      const [id, residence] = home.split('=');
      const page = await browser.newPage({ viewport: { width: 960, height: 640 }, reducedMotion: 'reduce' });
      await page.goto(`${BASE}/3d-design?quality=lite&residence=${residence}&tour=1`, { waitUntil: 'domcontentloaded' });
      await page.locator('section[data-inside="true"][data-phase="ready"]').waitFor({ timeout: 90000 });
      // Only the picture: no panels, no page around it.
      await page.addStyleTag({ content: 'body *:not(:has(canvas)):not(canvas) { visibility: hidden !important; }' });
      await page.waitForTimeout(6000);
      await page.locator('canvas').screenshot({ path: path.join(OUT, `${id}.jpg`), type: 'jpeg', quality: 86 });
      await page.close();
      console.log(id);
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
