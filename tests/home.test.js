// Home page (card grids) and community page (social feed).
const { app, request, resetDb, closeDb, createUser } = require('./helpers');
const { Post, Job } = require('../src/models');
const { buildSlug } = require('../src/services/jobs');

let rec; let banned;
const inDays = (n) => new Date(Date.now() + n * 86_400_000);
async function offer(title, author, post = {}, job = {}) {
  const p = await Post.create({ authorId: author.id, type: 'job', ...post });
  return Job.create({ postId: p.id, slug: buildSlug(title, 'Dakar'), title, companyName: 'Ba SA', location: 'Dakar', contractType: 'CDI', sector: 'Comptabilité', description: 'x'.repeat(40), applyEmail: 'a@b.sn', ...job });
}
const section = (html, id) => { const i = html.indexOf(`id="${id}"`); return i === -1 ? null : html.slice(i, html.indexOf('</section>', i)); };

beforeAll(async () => {
  await resetDb();
  rec = await createUser({ role: 'recruiter', companyName: 'Ba SA', firstName: 'Ba SA', lastName: '' });
  banned = await createUser({ role: 'recruiter', isBanned: true });
});
afterAll(closeDb);

test('empty site: home opens without empty sections', async () => {
  const html = (await request(app).get('/')).text;
  expect(html).toContain('Aucune offre ouverte');
  for (const id of ['premium-title', 'home-jobs', 'home-concours', 'home-bourse', 'home-spontanee', 'home-immigration', 'home-events', 'home-advice']) expect(html).not.toContain(`id="${id}"`);
});

test('home sections: each publication in its place; hidden, expired and past ones are absent', async () => {
  await offer('Offre premium', rec, { isFeatured: true, featuredUntil: inDays(3) });
  await offer('Offre ex premium', rec, { isFeatured: true, featuredUntil: inDays(-1) });
  await offer('Stage RH', rec, {}, { contractType: 'Stage' });
  await offer('Offre clôturée', rec, {}, { deadline: '2020-01-01' });
  await offer('Offre bloquée', rec, { status: 'pending_approval' });
  await offer('Offre bannie', banned);
  const event = (title, days, extra = {}) => Post.create({ authorId: rec.id, type: 'event', title, city: 'Dakar', eventDate: inDays(days), text: 'x', details: { eventKind: 'concours', place: 'UCAD' }, ...extra });
  await event('Concours ENA', 5);
  await event('Concours passé', -5);
  await event('Concours bloqué', 5, { status: 'pending_approval' });
  await Post.create({ authorId: rec.id, type: 'advice', title: 'Réussir son entretien', text: 'x' });
  await Post.create({ authorId: rec.id, type: 'advice', title: 'Conseil réseau', text: 'x', visibility: 'network' });

  const html = (await request(app).get('/')).text;
  expect(section(html, 'premium-title')).toContain('Offre premium');
  expect(section(html, 'premium-title')).not.toContain('Offre ex premium');
  expect(section(html, 'home-jobs')).toContain('Offre ex premium');
  expect(section(html, 'home-jobs')).toContain('Stage RH'); // internships are part of the job section
  expect(section(html, 'home-concours')).toContain('Concours ENA');
  expect(section(html, 'home-events')).toBeNull();
  expect(section(html, 'home-advice')).toContain('Réussir son entretien');
  for (const t of ['Offre clôturée', 'Offre bloquée', 'Offre bannie', 'Concours passé', 'Concours bloqué', 'Conseil réseau']) expect(html).not.toContain(t);
  expect(html).not.toContain('aria-label="Compte vérifié"'); // Ba SA is not verified
});

test('offers page: numbered pages keep the filters', async () => {
  for (let i = 0; i < 13; i += 1) await offer(`Caissier ${i}`, rec);
  const p1 = (await request(app).get('/offres?q=Caissier&contrat=CDI')).text.replace(/&amp;/g, '&');
  expect((p1.match(/data-tile-title/g) || []).length).toBe(12);
  expect(p1).toContain('href="/offres?q=Caissier&contrat=CDI&page=2"');
  const p2 = (await request(app).get('/offres?q=Caissier&contrat=CDI&page=2')).text;
  expect((p2.match(/data-tile-title/g) || []).length).toBe(1);
  expect(p2).toContain('rel="prev"');
  expect(p2).not.toContain('rel="next"');
});

test('community page holds the feed and is in the sitemap; fonts are served by the site', async () => {
  const html = (await request(app).get('/communaute')).text;
  expect(html).toContain('id="feed"');
  expect(html).toContain('Quoi de neuf');
  expect((await request(app).get('/sitemap.xml')).text).toContain('/communaute</loc>');
  const font = await request(app).get('/vendor/fonts/plus-jakarta-sans-latin-wght-normal.woff2');
  expect(font.status).toBe(200);
});
