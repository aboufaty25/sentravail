// Sections of the site (exams, scholarships…) and the admin list of offers.
const { app, request, resetDb, closeDb, createUser, loginAs } = require('./helpers');
const { Post, Job, sequelize } = require('../src/models');
const { buildSlug } = require('../src/services/jobs');
const { jobSchema } = require('../src/validators/job');

let admin; let rec; let trusted; let cand; let S;
const inDays = (n) => new Date(Date.now() + n * 86_400_000);
async function offer(title, job = {}, post = {}) {
  const p = await Post.create({ authorId: rec.id, type: 'job', ...post });
  await Job.create({ postId: p.id, slug: buildSlug(title, 'Dakar'), title, companyName: 'Ba SA', location: 'Dakar', contractType: 'CDI', sector: 'Santé', description: 'x'.repeat(40), applyEmail: 'a@b.sn', ...job });
  return Post.findByPk(p.id, { include: [{ model: Job, as: 'job' }] });
}
const exam = { category: 'concours', contractType: null, sector: null };
const grant = { category: 'bourse', contractType: null, sector: null, location: 'Canada' };
const body = (extra) => ({ title: 'Annonce test', companyName: 'Ministère', description: 'Une description assez longue pour être valide.', applyMode: 'email', applyEmail: 'a@b.sn', ...extra });
const multipart = (s, url, data) => Object.entries(data).reduce((r, [k, v]) => r.field(k, v), s.agent.post(`${url}?_csrf=${s.csrf}`));
const publish = (s, extra) => multipart(s, '/offres/nouvelle', body(extra));
const act = (s, data) => s.agent.post('/admin/offres/actions').type('form').send({ _csrf: s.csrf, ...data });
const titles = (html) => [...html.matchAll(/data-tile-title[^>]*>([^<]*)</g)].map((m) => m[1]);

beforeAll(async () => {
  await resetDb();
  admin = await createUser({ role: 'admin' });
  rec = await createUser({ role: 'recruiter', firstName: 'Ba SA', companyName: 'Ba SA' });
  trusted = await createUser({ role: 'recruiter', firstName: 'Campus', companyName: 'Campus', isVerified: true });
  cand = await createUser();
  const [a, r, t, c] = await Promise.all([admin, rec, trusted, cand].map((u) => loginAs(u)));
  S = { a, r, t, c };
});
beforeEach(() => Post.destroy({ where: {} }));
afterAll(closeDb);

describe('Sections', () => {
  test('each section lists its own announcements, on its page and on the home page', async () => {
    await offer('Comptable');
    await offer('Concours douanes', exam);
    await offer('Bourse Québec', grant);
    await offer('Concours clos', { ...exam, deadline: '2020-01-01' });
    await Post.create({ authorId: rec.id, type: 'event', title: 'Concours ENA', city: 'Dakar', eventDate: inDays(4), text: 'x', details: { eventKind: 'concours', place: 'UCAD' } });
    expect(titles((await request(app).get('/offres')).text).filter((t) => t !== 'x')).toEqual(['Comptable']);
    expect(titles((await request(app).get('/concours')).text)).toEqual(['Concours ENA', 'Concours douanes']);
    expect(titles((await request(app).get('/bourses')).text)).toEqual(['Bourse Québec']);
    expect(titles((await request(app).get('/emploi-spontane')).text)).toEqual([]);
    for (const gone of ['/immigration', '/emplois-afrique']) expect((await request(app).get(gone)).status).toBe(404);
    // A keyword search covers every section.
    expect(titles((await request(app).get('/offres?q=Québec')).text)).toEqual(['Bourse Québec']);
    const home = (await request(app).get('/')).text;
    expect(home).toContain('id="home-concours"');
    expect(home).toContain('id="home-bourse"');
    expect(home).not.toContain('id="home-spontanee"');
    expect(home).not.toContain('Le réseau social de l&#39;emploi');
    expect(home).not.toContain('data-admin-empty');
    // Admins see the empty sections, to fill them.
    expect((await S.a.agent.get('/')).text).toContain('data-admin-empty="spontanee"');
    expect((await request(app).get('/sitemap.xml')).text).toContain('/bourses</loc>');
  });

  test('home search: the chosen category filters the results', async () => {
    await offer('Agent douanes');
    await offer('Concours douanes', exam);
    const home = (await request(app).get('/')).text;
    expect(home).toContain('<select name="rubrique"');
    const go = async (qs) => titles((await request(app).get(`/offres?${qs}`).redirects(1)).text).sort();
    expect(await go('rubrique=&q=douanes')).toEqual(['Agent douanes', 'Concours douanes']);
    expect(await go('rubrique=emploi&q=douanes')).toEqual(['Agent douanes']);
    expect(await go('rubrique=concours&q=douanes')).toEqual(['Concours douanes']);
    expect(await go('rubrique=stage&q=douanes')).toEqual([]);
    expect((await request(app).get('/offres?rubrique=concours&q=')).headers.location).toBe('/concours');
    expect((await request(app).get('/offres?rubrique=constructor')).status).toBe(200);
  });

  test('announcement pages without contract or sector open; only real jobs carry JobPosting data', async () => {
    const [j, e, g] = [await offer('Comptable'), await offer('Concours douanes', exam), await offer('Bourse Québec', grant)];
    expect((await request(app).get(j.job.url)).text).toContain('"JobPosting"');
    for (const p of [e, g]) {
      const res = await request(app).get(p.job.url);
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('JobPosting');
      expect(res.text.replace(/<script[\s\S]*?<\/script>/g, '')).not.toMatch(/[>\s·]null[<\s·]/);
    }
    expect((await request(app).get('/communaute')).text).toContain('Bourse Québec');
    expect((await S.r.agent.get('/mes-offres')).status).toBe(200);
  });

  test('required fields follow the section', () => {
    const errs = (b) => { const r = jobSchema.safeParse(body(b)); return r.success ? [] : r.error.issues.map((i) => i.path[0]).sort(); };
    expect(errs({})).toEqual(['contractType', 'location', 'sector']);
    expect(errs({ category: 'concours', location: 'Dakar' })).toEqual([]);
    expect(errs({ category: 'spontanee', location: 'Dakar' })).toEqual(['sector']);
    expect(errs({ category: 'bourse', location: 'Dakar' })).toEqual(['country']);
    const ok = jobSchema.safeParse(body({ category: 'bourse', country: 'Canada', contractType: 'CDI' })).data;
    expect(ok).toMatchObject({ category: 'bourse', location: 'Canada', contractType: null, sector: null });
    expect(jobSchema.safeParse(body({ category: 'constructor', location: 'Dakar', contractType: 'CDI', sector: 'Santé' })).data.category).toBe('emploi');
  });

  test('scholarships: verified accounts and admins only, checked on the server', async () => {
    const d = { category: 'bourse', country: 'Maroc' };
    expect((await publish(S.r, d)).status).toBe(422);
    expect(await Job.count()).toBe(0);
    expect((await publish(S.t, d)).status).toBe(302);
    expect((await publish(S.a, { ...d, country: 'Canada' })).status).toBe(302);
    expect((await publish(S.r, { category: 'concours', location: 'Dakar' })).status).toBe(302);
    expect(await Job.count({ where: { category: 'bourse', location: ['Maroc', 'Canada'] } })).toBe(2);
    // Nor by editing an existing offer.
    const p = await offer('Comptable');
    const res = await multipart(S.r, `${p.job.url}/modifier`, body(d));
    expect(res.status).toBe(422);
    expect((await S.a.agent.get('/offres/nouvelle?categorie=bourse')).text).toContain("cat: 'bourse'");
  });
});

describe('Admin list of offers', () => {
  test('filters by state, section and text; also on the dashboard', async () => {
    await offer('Comptable');
    await offer('Vieille offre', { deadline: '2020-01-01' });
    await offer('Offre bloquée', {}, { status: 'pending_approval' });
    await offer('Offre star', {}, { isFeatured: true, featuredUntil: inDays(5) });
    await offer('Concours douanes', exam, { featureStatus: 'pending' });
    const seen = async (qs) => { const h = (await S.a.agent.get(`/admin/offres${qs}`)).text; return ['Comptable', 'Vieille offre', 'Offre bloquée', 'Offre star', 'Concours douanes'].filter((t) => new RegExp(`hover:underline">${t}<`).test(h)); };
    expect(await seen('')).toHaveLength(5);
    expect(await seen('?etat=ouvertes')).toEqual(['Comptable', 'Offre star', 'Concours douanes']);
    expect(await seen('?etat=premium')).toEqual(['Offre star']);
    expect(await seen('?etat=demandes')).toEqual(['Concours douanes']);
    expect(await seen('?etat=expirees')).toEqual(['Vieille offre']);
    expect(await seen('?etat=masquees')).toEqual(['Offre bloquée']);
    expect(await seen('?categorie=concours')).toEqual(['Concours douanes']);
    expect(await seen('?q=compta')).toEqual(['Comptable']);
    expect(await seen('?etat=constructor&q=%25')).toEqual([]);
    expect((await S.a.agent.get('/admin')).text).toContain('Offre star');
  });

  test('premium, hide, publish and delete, on several offers at once', async () => {
    const [a, b] = [await offer('Un'), await offer('Deux')];
    const ids = [a.id, b.id];
    const res = await act(S.a, { action: 'premium', ids, days: 15, back: '/admin/offres?etat=ouvertes' });
    expect(res.headers.location).toBe('/admin/offres?etat=ouvertes');
    await Promise.all([a.reload(), b.reload()]);
    for (const p of [a, b]) expect((p.featuredUntil - Date.now()) / 86_400_000).toBeCloseTo(15, 0);
    expect((await request(app).get('/')).text).toContain('id="premium-title"');
    await act(S.a, { action: 'normal', ids: a.id });
    await act(S.a, { action: 'masquer', ids: b.id });
    await Promise.all([a.reload(), b.reload()]);
    expect([a.isFeatured, b.isFeatured, b.status]).toEqual([false, false, 'rejected']);
    expect((await request(app).get(b.job.url)).status).toBe(404);
    await act(S.a, { action: 'publier', ids: b.id });
    expect((await request(app).get(b.job.url)).status).toBe(200);
    await act(S.a, { action: 'supprimer', ids });
    expect(await Post.count()).toBe(0);
  });

  test('section change: refused when a required field would be missing', async () => {
    const p = await offer('Concours caché');
    await act(S.a, { action: 'categorie', categorie: 'concours', ids: p.id });
    await p.job.reload();
    expect([p.job.category, p.job.contractType]).toEqual(['concours', null]);
    await act(S.a, { action: 'categorie', categorie: 'bourse', ids: p.id }); // needs a country
    await act(S.a, { action: 'categorie', categorie: 'emploi', ids: p.id }); // needs a contract
    await p.job.reload();
    expect(p.job.category).toBe('concours');
  });

  test('admins only, known actions only, no outside redirect', async () => {
    const p = await offer('Un');
    for (const s of [S.r, S.c]) expect((await act(s, { action: 'premium', ids: p.id })).status).toBe(403);
    expect((await act(S.a, { action: 'constructor', ids: p.id })).status).toBe(400);
    expect((await act(S.a, { action: 'normal', ids: p.id, back: '//evil.com' })).headers.location).toBe('/admin/offres');
    expect((await act(S.a, { action: 'supprimer' })).status).toBe(302);
    expect(await Post.count()).toBe(1);
  });
});

test('migration 019 upgrades an existing table, twice without harm', async () => {
  await Post.destroy({ where: {} });
  const qi = sequelize.getQueryInterface();
  await qi.removeColumn('jobs', 'category');
  await sequelize.query('ALTER TABLE jobs MODIFY sector VARCHAR(80) NOT NULL');
  await sequelize.sync(); // what happens at startup, before the migrations
  const { up } = require('../src/migrations/019-job-category');
  await up(qi, require('sequelize').DataTypes, sequelize);
  await up(qi, require('sequelize').DataTypes, sequelize);
  const cols = await qi.describeTable('jobs');
  expect([cols.category.defaultValue, cols.sector.allowNull, cols.contractType.allowNull]).toEqual(['emploi', true, true]);
});
