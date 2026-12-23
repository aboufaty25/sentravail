const env = require('../config/env');
const { Post } = require('../models');
const { feedPage, hydrate, postInclude, latest } = require('../services/posts');
const jobs = require('../services/jobs');
const cvShowcase = require('../services/cvShowcase');

const HOME_ALL = { q: '', ville: '', secteur: '', contrat: '', page: 1 };

// Home page: a storefront of card grids (premium offers, latest offers, CVs, internships, events, tips).
async function home(req, res) {
  const startOfToday = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const [premium, offers, internships, events, advice, cvSlider] = await Promise.all([
    jobs.featuredJobs(req.user, 8),
    jobs.search(HOME_ALL, req.user),
    jobs.search({ ...HOME_ALL, contrat: 'Stage' }, req.user),
    latest('event', { limit: 8, since: startOfToday }),
    latest('advice', { limit: 4 }),
    cvShowcase.slider(),
  ]);
  return res.render('pages/home', {
    title: "SenTravail — Offres d'emploi, stages et concours au Sénégal",
    metaDescription: "Offres d'emploi, stages, concours, salons de recrutement et conseils carrière au Sénégal. Postulez gratuitement, même sans compte.",
    canonical: `${env.APP_URL}/`,
    activeTab: 'home', fluid: true,
    premium, offers: offers.posts, internships: internships.posts.slice(0, 8), events, advice, cvSlider,
  });
}

// Community page: the social feed (publish, like, comment, share).
async function community(req, res) {
  // Open to everyone (indexable): guests see the public feed.
  const since = new Date();
  // Admin offers and featured offers come first inside the feed itself (services/posts).
  const { posts, hasMore } = await feedPage({ viewer: req.user, page: 1, since });
  // Just-published post: pin it on top for its author, once.
  const freshId = Number.parseInt(req.query.nouveau, 10);
  let fresh = null;
  if (freshId && req.user) {
    fresh = await Post.findOne({ where: { id: freshId, authorId: req.user.id }, include: postInclude() });
    if (fresh) await hydrate([fresh], req.user);
  }
  const feedPosts = fresh ? posts.filter((p) => p.id !== fresh.id) : posts;
  return res.render('pages/community', {
    title: "Communauté — Le réseau social de l'emploi au Sénégal",
    metaDescription: "Le fil de la communauté SenTravail : offres, candidats disponibles, recrutements réussis, événements et conseils carrière au Sénégal.",
    canonical: `${env.APP_URL}/communaute`,
    activeTab: 'community', fresh, posts: feedPosts, hasMore, page: 1, since: since.getTime(),
    cvSlider: await cvShowcase.slider(),
  });
}

function menu(req, res) {
  res.render('pages/menu', { title: 'Menu', activeTab: 'menu', noAds: true });
}

const STATIC_PAGES = {
  about: 'À propos',
  contact: 'Contact',
  privacy: 'Politique de confidentialité',
  terms: "Conditions d'utilisation",
};

function staticPage(key) {
  return (req, res) => res.render(`pages/static/${key}`, { title: STATIC_PAGES[key] });
}

module.exports = { home, community, menu, staticPage };
