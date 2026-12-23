// Sections of the site an offer can belong to (jobs.category). Internships are not a
// category: they are offers of the "emploi" section with the "Stage" contract.
//   path: list page · place: 'city' (Senegalese city) or 'country' (free text)
//   contract / sector: required fields · trusted: verified accounts and admins only
//   jobPosting: real job openings, the only pages allowed in Google for Jobs
const JOB_CATEGORIES = {
  emploi: {
    path: '/offres', label: "Offre d'emploi", plural: "Offres d'emploi", short: 'Emploi', icon: 'briefcase', cover: 'from-[#0a0e3d] via-brand-600 to-[#3b46a8]',
    place: 'city', contract: true, sector: true, jobPosting: true, hint: 'CDI, CDD, stages, missions',
    intro: "Découvrez les offres d'emploi des entreprises et institutions qui recrutent au Sénégal : CDI, CDD, stages et missions, dans tous les secteurs d'activité.",
  },
  spontanee: {
    path: '/emploi-spontane', label: 'Emploi spontané', plural: 'Emploi spontané', short: 'Emploi spontané', icon: 'mail', cover: 'from-[#0f766e] via-[#0d9488] to-[#5eead4]',
    place: 'city', contract: false, sector: true, hint: 'Candidatures spontanées',
    intro: 'Ces entreprises et institutions acceptent les candidatures spontanées : envoyez votre CV, même sans offre ouverte.',
  },
  concours: {
    path: '/concours', label: 'Concours', plural: 'Concours', short: 'Concours', icon: 'star', cover: 'from-[#4c1d95] via-[#6d28d9] to-[#a78bfa]',
    place: 'city', contract: false, sector: false, hint: 'Fonction publique et grandes écoles',
    intro: 'Concours de la fonction publique, des grandes écoles et des institutions au Sénégal : conditions, dossiers et dates limites.',
  },
  bourse: {
    path: '/bourses', label: 'Bourse', plural: 'Bourses', short: 'Bourses', icon: 'academic', cover: 'from-[#064e3b] via-[#00853f] to-[#4ade80]',
    place: 'country', contract: false, sector: false, trusted: true, hint: "Bourses d'études et de formation",
    intro: "Bourses d'études, de recherche et de formation ouvertes aux étudiants sénégalais, au Sénégal et à l'étranger.",
  },
  immigration: {
    path: '/immigration', label: 'Immigration', plural: 'Immigration', short: 'Immigration', icon: 'send', cover: 'from-[#7f1d1d] via-[#b91c1c] to-[#f87171]',
    place: 'country', contract: false, sector: false, trusted: true, hint: "Travailler ou étudier à l'étranger",
    intro: "Programmes officiels pour travailler, étudier ou s'installer à l'étranger. Méfiez-vous de toute personne qui vous demande de l'argent.",
  },
};
const JOB_CATEGORY_KEYS = Object.keys(JOB_CATEGORIES);

const categoryOf = (job) => JOB_CATEGORIES[job?.category] || JOB_CATEGORIES.emploi;

// Label of an offer on cards: an internship is named as such.
const categoryLabel = (job) => (categoryOf(job) === JOB_CATEGORIES.emploi && job.contractType === 'Stage' ? 'Stage' : categoryOf(job).label);

// Scholarships and emigration attract scams: verified accounts and admins only.
function canUseCategory(user, key) {
  const c = Object.hasOwn(JOB_CATEGORIES, String(key)) && JOB_CATEGORIES[key];
  return !!c && !!user && (!c.trusted || user.role === 'admin' || (user.role === 'recruiter' && !!user.isVerified));
}

module.exports = { JOB_CATEGORIES, JOB_CATEGORY_KEYS, categoryOf, categoryLabel, canUseCategory };
