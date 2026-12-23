// AdSense configured for this file only (env is read when modules load).
process.env.ADSENSE_CLIENT_ID = 'ca-pub-1234567890123456';
process.env.ADSENSE_SLOT_FEED = '1111111111';
process.env.ADSENSE_SLOT_JOB = '3333333333';

const { app, request, resetDb, closeDb, createUser, loginAs } = require('./helpers');
const { Post, Job } = require('../src/models');
const { buildSlug } = require('../src/services/jobs');

let user; let s; let job;
beforeAll(async () => {
  await resetDb();
  user = await createUser({ email: 'u@ex.com', role: 'recruiter' });
  s = await loginAs(user);
  // A mixed feed: 10 offers and 4 career tips.
  for (let i = 0; i < 14; i += 1) {
    if (i % 4 === 1) { await Post.create({ type: 'advice', title: 'Conseil', authorId: user.id, text: `Post ${i}` }); continue; }
    const post = await Post.create({ authorId: user.id, type: 'job' });
    job = await Job.create({ postId: post.id, slug: buildSlug(`Chauffeur ${i}`, 'Dakar'), title: `Chauffeur ${i}`, companyName: 'Ba', location: 'Dakar', contractType: 'CDI', sector: 'Logistique & Transport', description: 'x'.repeat(40), applyEmail: 'a@b.sn' });
  }
});
afterAll(closeDb);

test('ads.txt is generated from the publisher id', async () => {
  const res = await request(app).get('/ads.txt');
  expect(res.status).toBe(200);
  expect(res.text).toBe('google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
});

test('CSP allows Google ad domains', async () => {
  const csp = (await request(app).get('/offres')).headers['content-security-policy'];
  expect(csp).toContain('https://pagead2.googlesyndication.com');
  expect(csp).toMatch(/frame-src[^;]*doubleclick/);
});

test('ads load directly (no cookie banner), with early connections to Google', async () => {
  const res = await request(app).get('/offres');
  expect(res.text).toContain('src="/js/ads.js?v=');
  expect(res.text).toContain('data-client="ca-pub-1234567890123456"');
  expect(res.text).not.toContain('consent-banner');
  expect(res.text).toContain('<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>');
  const js = (await request(app).get('/js/ads.js')).text;
  expect(js).not.toContain('st_consent');
  expect(js).toContain('pagead2.googlesyndication.com/pagead/js/adsbygoogle.js');
});

test('one manual ad per page, at the top: feed after the 1st offer only, job page under the title only, none in the side columns', async () => {
  // Walk the whole feed (FEED_PAGE_SIZE is 3 in tests) as infinite scroll does, then count the
  // offers shown before each feed ad.
  const home = await s.agent.get('/communaute');
  expect((home.text.match(/data-ad-slot-wrapper/g) || []).length).toBe(1); // no side-column units
  let html = home.text.slice(home.text.indexOf('id="feed"'));
  let next = html.match(/hx-get="(\/fil\?[^"]+)"/);
  while (next) {
    const page = (await s.agent.get(next[1].replace(/&amp;/g, '&'))).text;
    html += page;
    next = page.match(/hx-get="(\/fil\?[^"]+)"/);
  }
  const ads = [...html.matchAll(/<div data-ad-slot-wrapper data-ad-place="feed"/g)];
  const offersBefore = ads.map((m) => (html.slice(0, m.index).match(/data-post-type="job"/g) || []).length);
  expect(offersBefore).toEqual([1]); // a single unit in the whole feed
  expect(html).not.toContain('data-ad-lazy'); // no lazy loading
  const jobPage = (await request(app).get(`/offres/${job.slug}`)).text;
  expect((jobPage.match(/data-ad-slot-wrapper/g) || []).length).toBe(1);
  expect(jobPage.indexOf('data-ad-place="jobTop"')).toBeGreaterThan(jobPage.indexOf('id="job-title"'));
  expect(jobPage.indexOf('data-ad-place="jobTop"')).toBeLessThan(jobPage.indexOf('Description du poste'));
  expect(jobPage).not.toContain('data-ad-place="jobBottom"');
  expect(jobPage).not.toContain('data-ad-place="sidebar"');
});

test('no lazy loading: every unit is requested at once (not in hidden columns); no empty box', async () => {
  const js = (await request(app).get('/js/ads.js')).text;
  expect(js).not.toContain('IntersectionObserver');
  expect(js).not.toContain('data-ad-lazy');
  expect(js).toContain('offsetParent');
  expect(js).toContain('ad-filled');
  const css = (await request(app).get('/css/app.css')).text;
  // Folded without constraining or clipping it (Google refuses to size an ad in a parent with a
  // fixed height or overflow: hidden, notably full-width ads on phones).
  const folded = css.match(/\.ad-unit:not\(\.ad-filled\)\{([^}]*)\}/)[1];
  expect(folded).not.toMatch(/max-height|overflow|height:0/);
  expect(css).toMatch(/\.ad-unit:not\(\.ad-filled\)>p\{display:none\}/);
  const home = (await s.agent.get('/')).text;
  expect(home).toMatch(/data-ad-slot-wrapper[^>]*class="ad-unit /);
  expect(home).not.toMatch(/data-ad-slot-wrapper[^>]*class="[^"]*overflow-hidden/);
  // adsbygoogle.push() fills the FIRST empty <ins> of the page: no <ins> may exist before its
  // unit is requested, otherwise Google fills the wrong unit and the requested one stays folded.
  expect(home).not.toContain('<ins');
  expect(js).toContain("document.createElement('ins')");
  expect(js).toMatch(/MutationObserver[\s\S]*subtree: true/);
});

test('admin settings override .env: publisher id, default unit, on/off switch, ads.txt', async () => {
  const { SiteSetting } = require('../src/models');
  const adsConfig = require('../src/services/adsConfig');
  const adm = await loginAs(await createUser({ role: 'admin' }));
  expect((await s.agent.get('/admin/publicites')).status).toBe(403);
  expect((await adm.agent.get('/admin/publicites')).status).toBe(200);
  const post = (body) => adm.agent.post('/admin/publicites').type('form').send({ _csrf: adm.csrf, ...body });
  expect((await post({ enabled: 'on', client: 'pub-123', defaultSlot: '6556069017' })).status).toBe(422);
  expect((await s.agent.post('/admin/publicites').type('form').send({ _csrf: s.csrf, client: 'ca-pub-1531184274736744' })).status).toBe(403);
  expect((await post({ enabled: 'on', client: 'ca-pub-1531184274736744', defaultSlot: '6556069017', feed: '', jobTop: '' })).status).toBe(302);
  expect(adsConfig.current().slots).toEqual({ feed: '6556069017', jobTop: '6556069017' });
  expect((await request(app).get('/ads.txt')).text).toBe('google.com, pub-1531184274736744, DIRECT, f08c47fec0942fa0\n');
  expect((await request(app).get(`/offres/${job.slug}`)).text).toContain('data-ad-slot="6556069017"');
  // Switched off: no ad code at all.
  await post({ client: 'ca-pub-1531184274736744', defaultSlot: '6556069017' });
  const off = (await request(app).get(`/offres/${job.slug}`)).text;
  expect(off).not.toContain('adsbygoogle');
  expect(off).not.toContain('/js/ads.js');
  await SiteSetting.destroy({ where: { key: adsConfig.KEYS } });
  await adsConfig.load();
});

test.each(['/connexion', '/inscription', '/mot-de-passe-oublie', '/offres/nouvelle', '/publier', '/cv/creer', '/admin', '/notifications', '/menu', '/mes-offres'])(
  'no ads on %s',
  async (url) => {
    const res = await s.agent.get(url);
    expect(res.text).not.toContain('adsbygoogle');
    expect(res.text).not.toContain('/js/ads.js');
  }
);

test('no ads on error pages', async () => {
  const res = await request(app).get('/nexiste-pas');
  expect(res.status).toBe(404);
  expect(res.text).not.toContain('/js/ads.js');
});
