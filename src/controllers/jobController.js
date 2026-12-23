const { Post, Job, Application } = require('../models');
const env = require('../config/env');
const { jobSchema, searchSchema } = require('../validators/job');
const { fieldErrors } = require('../validators/auth');
const jobs = require('../services/jobs');
const posts = require('../services/posts');
const { saveImage } = require('../services/storage');
const notifications = require('../services/notifications');
const moderation = require('../services/moderation');
const indexing = require('../services/googleIndexing');
const rich = require('../utils/richDescription');
const { absoluteUrl, imageUrl, queryString } = require('../utils/viewHelpers');
const { baseScore, refreshScore } = require('../services/feedRanking');
const { adjustCounter } = require('../utils/counters');
const { CITIES, SECTORS, CONTRACT_TYPES } = require('../config/constants');
const { JOB_CATEGORIES, JOB_CATEGORY_KEYS, categoryOf, categoryLabel, canUseCategory } = require('../config/jobCategories');

const APPLY_LINK_VERIFIED = 'Le lien externe de candidature est réservé aux comptes vérifiés. Choisissez « Par email » ou demandez le badge vérifié.';
const CATEGORY_TRUSTED = 'Cette rubrique est réservée aux comptes vérifiés. Choisissez une autre rubrique ou demandez le badge vérifié.';
const formLocals = { CITIES, SECTORS, CONTRACT_TYPES, canUseCategory, noAds: true };

function notFound() {
  const err = new Error("Cette offre n'existe pas ou n'est plus disponible.");
  err.status = 404;
  return err;
}

function forbidden() {
  const err = new Error("Vous ne pouvez pas modifier cette offre.");
  err.status = 403;
  return err;
}

const jobFields = (d) => ({
  category: d.category,
  title: d.title,
  companyName: d.companyName,
  location: d.location,
  contractType: d.contractType,
  sector: d.sector,
  salary: d.salary || null,
  description: d.description,
  requirements: null, // merged into the description (single field)
  benefits: null,
  applyMode: d.applyMode,
  applyEmail: d.applyMode === 'email' ? d.applyEmail : null, // 'platform': managed in the ATS
  applyUrl: d.applyMode === 'link' ? d.applyUrl : null,
  deadline: d.deadline || null,
});

// ---------- Create ----------

function newForm(req, res) {
  const u = req.user;
  res.render('pages/jobs/form', {
    ...formLocals,
    title: 'Publier une offre',
    mode: 'create',
    errors: {},
    values: {
      category: canUseCategory(u, req.query.categorie) ? req.query.categorie : 'emploi',
      companyName: u.companyName || '',
      // Recruiters manage applications on SenTravail by default; admins publish for other companies.
      applyMode: u.role === 'admin' ? 'email' : 'platform',
      // Admins publish for other companies: no default email, so it is never forgotten.
      applyEmail: u.role === 'admin' ? '' : u.email,
      location: u.city || '',
      sector: u.sector || '',
      isOfficial: u.role === 'admin' ? 'on' : '',
    },
  });
}

async function create(req, res) {
  const body = req.body || {};
  const parsed = jobSchema.safeParse(body);
  if (!parsed.success) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: 'Publier une offre', mode: 'create', errors: fieldErrors(parsed.error), values: body });
  }
  const d = parsed.data;
  const isAdmin = req.user.role === 'admin';
  if (!canUseCategory(req.user, d.category)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: 'Publier une offre', mode: 'create', errors: { category: CATEGORY_TRUSTED }, values: body });
  }
  // Description: its visible text and its link targets (anti-scam filter, link rule).
  const texts = [d.title, d.companyName, rich.toText(d.description), ...rich.hrefs(d.description), d.salary, d.text];
  if (!moderation.canPostLinks(req.user) && moderation.hasExternalLink(texts)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: 'Publier une offre', mode: 'create', errors: { description: moderation.MESSAGES.link }, values: body });
  }
  if (d.applyMode === 'link' && !moderation.canPostLinks(req.user)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: 'Publier une offre', mode: 'create', errors: { applyUrl: APPLY_LINK_VERIFIED }, values: body });
  }
  const decision = await moderation.decidePublication(req.user, [...texts, d.applyMode === 'link' ? d.applyUrl : '']);

  // Company logo: uploaded with the offer, else the recruiter's own logo (admins publish for
  // other companies, so no default for them). The other file is the offer's own image.
  const logoFile = req.files?.companyLogo?.[0];
  const imageFile = req.files?.image?.[0];
  let companyLogo = req.user.role === 'admin' ? null : req.user.companyLogo || (req.user.role === 'recruiter' ? req.user.avatarUrl : null) || null;
  if (logoFile) {
    companyLogo = await saveImage(logoFile.buffer, 'logos');
    if (req.user.role === 'recruiter' && !req.user.companyLogo) await req.user.update({ companyLogo });
  }
  const image = imageFile ? await saveImage(imageFile.buffer, 'jobs') : null;

  // Admin offers are official and featured by default; recruiters may request featuring.
  const official = isAdmin && d.isOfficial === 'on';
  const now = new Date();
  const post = await Post.create({
    authorId: req.user.id,
    type: 'job',
    text: d.text || null,
    visibility: 'public',
    ...decision,
    isFeatured: official,
    featuredUntil: official ? jobs.featuredUntilDate(now) : null,
    // Every recruiter offer is submitted to the admin for featuring (no checkbox).
    featureStatus: official ? 'approved' : isAdmin ? 'none' : 'pending',
    score: baseScore({ createdAt: now }),
  });
  const job = await Job.create({
    ...jobFields(d),
    postId: post.id,
    slug: jobs.buildSlug(d.title, d.location),
    companyLogo,
    image,
    isOfficial: official,
  });

  if (decision.status !== 'published') {
    req.flash('info', moderation.MESSAGES.pendingFilter);
    return res.redirect(job.url);
  }
  await notifications.notifyFollowersOfJob(req.user, post, job);
  indexing.notifyJob(job);
  req.flash(
    'success',
    post.featureStatus === 'pending'
      ? 'Offre publiée. Votre demande de mise à la une sera examinée par notre équipe.'
      : 'Offre publiée.'
  );
  return res.redirect(job.url);
}

// ---------- Show ----------

async function show(req, res, next) {
  const post = await jobs.findBySlug(req.params.slug);
  if (!post || !post.job || !posts.canView(post, req.user)) return next(notFound());
  if (!req.user || req.user.id !== post.authorId) {
    await adjustCounter(Post, post.id, 'viewsCount', 1);
    await refreshScore(post.id);
  }
  await posts.hydrate([post], req.user);
  const j = post.job;
  // Back from the mail app: reopen the "did you send it?" step for this offer.
  let pendingApplicationId = null;
  const mine = req.user ? { candidateId: req.user.id } : { id: req.session.applications || [] };
  if (req.user || req.session.applications?.length) {
    const pending = await Application.findOne({ where: { jobPostId: post.id, status: 'opened_mail', ...mine }, order: [['id', 'DESC']] });
    if (pending) pendingApplicationId = pending.id;
  }
  const [similarPosts, cvSlider, premium] = await Promise.all([jobs.similar(post, 4), require('../services/cvShowcase').slider(), jobs.featuredJobs(req.user, 6)]);
  return res.render('pages/jobs/show', {
    similarPosts,
    cvSlider,
    premium: premium.filter((p) => p.id !== post.id).slice(0, 5),
    activeTab: activeTabOf(j.category),
    fluid: true,
    pendingApplicationId,
    autoApply: req.query.postuler === '1' && !pendingApplicationId,
    title: `${j.title} — ${j.companyName} (${j.location})`,
    metaDescription: `${j.contractType || categoryLabel(j)} · ${j.location} · ${j.companyName}. ${rich.toText(j.description).replace(/\s+/g, ' ').slice(0, 120)}`,
    ogType: 'article',
    canonical: `${env.APP_URL}${j.url}`,
    post,
    job: j,
    canManage: jobs.canManage(post, req.user),
    jsonLd: jobPostingJsonLd(post),
    ...jobOgImage(j),
  });
}

// Link preview image (Facebook, WhatsApp…): the offer image, else the site's default share
// image (large preview; a small company logo makes a poor preview).
function jobOgImage(j) {
  if (j.image) return { ogImage: absoluteUrl(imageUrl(j.image, 1200)), ogImageAlt: j.title, ogLargeImage: true };
  return {};
}

// Region (addressRegion) of the usual cities, for Google for Jobs location matching.
const REGIONS = {
  Dakar: 'Dakar', Pikine: 'Dakar', 'Guédiawaye': 'Dakar', Rufisque: 'Dakar', Diamniadio: 'Dakar',
  'Thiès': 'Thiès', Mbour: 'Thiès', 'Saint-Louis': 'Saint-Louis', Kaolack: 'Kaolack', Ziguinchor: 'Ziguinchor',
  Touba: 'Diourbel', Diourbel: 'Diourbel', Louga: 'Louga', Tambacounda: 'Tambacounda', Kolda: 'Kolda',
  Fatick: 'Fatick', Matam: 'Matam', Kaffrine: 'Kaffrine', 'Kédougou': 'Kédougou', 'Sédhiou': 'Sédhiou',
};

// "150 000 FCFA / mois", "200.000 - 300.000 F CFA par mois", "1,5 million FCFA"… → schema.org MonetaryAmount.
// Returns null when the text has no usable amount ("À négocier", "Selon profil").
function parseSalary(text) {
  if (!text) return null;
  const t = String(text).toLowerCase().replace(/\u00a0|\u202f/g, ' ');
  const amounts = [];
  const re = /(\d{1,3}(?:[ .]\d{3})+|\d+(?:,\d+)?)\s*(millions?|k\b)?/g;
  let m;
  while ((m = re.exec(t))) {
    let n = Number(m[1].replace(/[ .]/g, '').replace(',', '.'));
    if (m[2]?.startsWith('million')) n *= 1e6;
    else if (m[2] === 'k') n *= 1e3;
    if (n >= 1000) amounts.push(Math.round(n));
  }
  if (!amounts.length) return null;
  const unit = /heure|\/\s*h\b/.test(t) ? 'HOUR' : /jour|journ/.test(t) ? 'DAY' : /semaine/.test(t) ? 'WEEK' : /\ban\b|année|annuel|\/\s*an/.test(t) ? 'YEAR' : 'MONTH';
  const value = { '@type': 'QuantitativeValue', unitText: unit };
  if (amounts.length > 1) Object.assign(value, { minValue: Math.min(...amounts), maxValue: Math.max(...amounts) });
  else value.value = amounts[0];
  return { '@type': 'MonetaryAmount', currency: /€|eur/.test(t) ? 'EUR' : 'XOF', value };
}

// JobPosting structured data (Google for Jobs). None for an expired or hidden offer, so
// Google drops it from job results as soon as it re-reads the page.
function jobPostingJsonLd(post) {
  const j = post.job;
  if (j.isExpired || post.status !== 'published' || !categoryOf(j).jobPosting) return null;
  const contractMap = { CDI: 'FULL_TIME', CDD: 'TEMPORARY', Stage: 'INTERN', Freelance: 'CONTRACTOR', 'Temps partiel': 'PART_TIME', Journalier: 'PER_DIEM' };
  const address = { '@type': 'PostalAddress', addressLocality: j.location, addressCountry: 'SN' };
  if (REGIONS[j.location]) address.addressRegion = REGIONS[j.location];
  const data = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: j.title,
    description: mergedDescription(j),
    identifier: { '@type': 'PropertyValue', name: 'SenTravail', value: String(j.id) },
    datePosted: new Date(post.createdAt).toISOString(),
    employmentType: contractMap[j.contractType],
    hiringOrganization: { '@type': 'Organization', name: j.companyName, ...(j.companyLogo ? { logo: absoluteUrl(j.companyLogo) } : {}) },
    jobLocation: { '@type': 'Place', address },
    industry: j.sector,
    directApply: j.applyMode !== 'link',
    url: `${env.APP_URL}${j.url}`,
  };
  if (j.image) data.image = absoluteUrl(imageUrl(j.image, 1200));
  const salary = parseSalary(j.salary);
  if (salary) data.baseSalary = salary;
  if (j.deadline) data.validThrough = `${j.deadline}T23:59:59Z`;
  // Escape "<" so user text can never close the <script> tag.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

// ---------- Edit / delete ----------

async function loadManaged(req) {
  const post = await jobs.findBySlug(req.params.slug);
  if (!post || !post.job) throw notFound();
  if (!jobs.canManage(post, req.user)) throw forbidden();
  return post;
}

// Older offers had separate "profile" and "benefits" fields: shown together in the single
// description, as HTML (what the editor and the offer page use).
function mergedDescription(j) {
  const extra = [j.requirements && `<h3>Profil recherché</h3>${rich.textToHtml(j.requirements)}`, j.benefits && `<h3>Avantages</h3>${rich.textToHtml(j.benefits)}`].filter(Boolean).join('');
  return rich.toHtml(j.description) + extra;
}

async function editForm(req, res) {
  const post = await loadManaged(req);
  res.render('pages/jobs/form', {
    ...formLocals,
    title: "Modifier l'offre",
    mode: 'edit',
    job: post.job,
    errors: {},
    values: { ...post.job.get({ plain: true }), country: categoryOf(post.job).place === 'city' ? '' : post.job.location, description: mergedDescription(post.job), text: post.text || '', isOfficial: post.job.isOfficial ? 'on' : '' },
  });
}

async function update(req, res) {
  const post = await loadManaged(req);
  const body = req.body || {};
  const parsed = jobSchema.safeParse(body);
  if (!parsed.success) {
    return res.status(422).render('pages/jobs/form', {
      ...formLocals, title: "Modifier l'offre", mode: 'edit', job: post.job, errors: fieldErrors(parsed.error), values: body,
    });
  }
  const d = parsed.data;
  // Description: its visible text and its link targets (anti-scam filter, link rule).
  const texts = [d.title, d.companyName, rich.toText(d.description), ...rich.hrefs(d.description), d.salary, d.text];
  if (!moderation.canPostLinks(req.user) && moderation.hasExternalLink(texts)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: "Modifier l'offre", mode: 'edit', job: post.job, errors: { description: moderation.MESSAGES.link }, values: body });
  }
  if (d.applyMode === 'link' && !moderation.canPostLinks(req.user)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: "Modifier l'offre", mode: 'edit', job: post.job, errors: { applyUrl: APPLY_LINK_VERIFIED }, values: body });
  }
  if (d.category !== post.job.category && !canUseCategory(req.user, d.category)) {
    return res.status(422).render('pages/jobs/form', { ...formLocals, title: "Modifier l'offre", mode: 'edit', job: post.job, errors: { category: CATEGORY_TRUSTED }, values: body });
  }
  // An edit introducing banned terms sends the offer back to moderation.
  const found = req.user.role === 'admin' ? [] : await moderation.findBannedTerms([...texts, d.applyMode === 'link' ? d.applyUrl : '']);
  if (found.length) await post.update({ status: 'pending_approval', moderationReason: 'filter', moderationNote: `Termes détectés : ${found.join(', ')}`.slice(0, 300) });
  const changes = jobFields(d);
  const imageFile = req.files?.image?.[0];
  const logoFile = req.files?.companyLogo?.[0];
  if (imageFile) changes.image = await saveImage(imageFile.buffer, 'jobs');
  else if (body.removeImage === 'on') changes.image = null;
  if (logoFile) changes.companyLogo = await saveImage(logoFile.buffer, 'logos');
  else if (body.removeLogo === 'on') changes.companyLogo = null;
  const wasIndexed = categoryOf(post.job).jobPosting;
  await post.job.update(changes); // slug is kept so shared links keep working
  await post.update({ text: d.text || null });
  // Held by the filter: the page is hidden, Google must drop it; otherwise re-read it.
  // Moved out of the job sections: Google re-reads the page to drop it from its job results.
  indexing.notifyJob(wasIndexed ? { slug: post.job.slug } : post.job, post.status === 'published' ? 'URL_UPDATED' : 'URL_DELETED');
  req.flash('success', 'Offre mise à jour.');
  return res.redirect(post.job.url);
}

async function destroy(req, res) {
  const post = await loadManaged(req);
  const slug = post.job.slug;
  await post.destroy(); // job, reactions, comments and saves cascade
  indexing.notifyJob({ slug }, 'URL_DELETED');
  req.flash('success', 'Offre supprimée.');
  return res.redirect(req.user.role === 'admin' && req.user.id !== post.authorId ? '/offres' : '/mes-offres');
}

// ---------- Search & lists ----------

const activeTabOf = (key) => (['concours', 'bourse'].includes(key) ? key : 'jobs');

// List page of one section. A keyword search on /offres covers every section.
function listPage(key) {
  const cat = JOB_CATEGORIES[key];
  return async (req, res) => {
    const filters = searchSchema.parse(req.query);
    if (!cat.contract) filters.contrat = '';
    // Category chosen in the home page search: other sections have their own page.
    const rubrique = key === 'emploi' ? req.query.rubrique : '';
    if (rubrique === 'stage') return res.redirect(`/offres${queryString({ contrat: 'Stage', q: filters.q })}`);
    if (rubrique !== 'emploi' && JOB_CATEGORY_KEYS.includes(rubrique)) return res.redirect(`${JOB_CATEGORIES[rubrique].path}${queryString({ q: filters.q })}`);
    const jobsOnly = rubrique === 'emploi';
    const everywhere = key === 'emploi' && !!filters.q && !filters.contrat && !jobsOnly;
    const [result, premium, events] = await Promise.all([
      jobs.search({ ...filters, category: everywhere ? undefined : key }, req.user),
      jobs.featuredJobs(req.user, 5),
      // Exams announced by members as events, with their date.
      key === 'concours' && filters.page === 1 && !filters.q && !filters.ville ? posts.upcomingEvents('concours') : [],
    ]);
    const pages = Math.max(1, Math.ceil(result.total / jobs.SEARCH_PAGE_SIZE));
    const stage = filters.contrat === 'Stage';
    const name = stage && key === 'emploi' ? 'Stages' : cat.plural;
    const parts = [filters.q, stage ? '' : filters.contrat, filters.secteur, filters.ville && `à ${filters.ville}`].filter(Boolean);
    return res.render('pages/jobs/index', {
      title: parts.length ? `${name} : ${parts.join(' · ')}` : cat.place === 'city' ? `${name} au Sénégal` : name,
      metaDescription: key === 'emploi'
        ? `${result.total} offres d'emploi au Sénégal${filters.ville ? ` à ${filters.ville}` : ''} : CDI, CDD, stages… Postulez gratuitement sur SenTravail.`
        : cat.intro,
      activeTab: activeTabOf(key),
      fluid: true,
      ...result, filters, page: filters.page, pages, premium, events, everywhere, jobsOnly, name, cat, categoryKey: key,
      PLACES: cat.place === 'city' ? CITIES : [],
      SECTORS, CONTRACT_TYPES,
    });
  };
}
const index = listPage('emploi');
const sections = JOB_CATEGORY_KEYS.filter((k) => k !== 'emploi').map((k) => ({ path: JOB_CATEGORIES[k].path, handler: listPage(k) }));

async function mine(req, res) {
  const list = await Post.findAll({
    where: { authorId: req.user.id, type: 'job' },
    include: [{ model: Job, as: 'job', required: true }],
    order: [['createdAt', 'DESC']],
    limit: 100,
  });
  const counts = await require('./applicationController').countsByJob(list.map((p) => p.id));
  res.render('pages/jobs/mine', { title: 'Mes offres', noAds: true, posts: list, counts });
}

async function byRecruiter(user, viewer) {
  // Job offers are public pages (SEO), so the profile lists all published ones.
  const own = viewer && (viewer.id === user.id || viewer.role === 'admin');
  const list = await Post.findAll({
    where: { authorId: user.id, type: 'job', ...(own ? {} : { status: 'published' }) },
    include: posts.postInclude(),
    order: [['createdAt', 'DESC']],
    limit: 30,
  });
  return posts.hydrate(list, viewer);
}

async function sidebarFeatured(req, res) {
  const list = await jobs.featuredJobs(req.user, 4);
  res.set('Cache-Control', 'private, max-age=60');
  res.render('partials/featuredSidebar', { layout: false, posts: list });
}

module.exports = { sections, sidebarFeatured, newForm, create, show, editForm, update, destroy, index, mine, byRecruiter, jobPostingJsonLd, parseSalary };
