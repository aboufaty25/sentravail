const { z } = require('zod');
const { CITIES, SECTORS, CONTRACT_TYPES } = require('../config/constants');
const { JOB_CATEGORIES, JOB_CATEGORY_KEYS } = require('../config/jobCategories');
const rich = require('../utils/richDescription');

const text = (min, max, label) =>
  z.string().trim().min(min, `${label} : ${min} caractères minimum.`).max(max, `${label} : ${max} caractères maximum.`);
const optional = (max) => z.string().trim().max(max, `${max} caractères maximum.`).optional().default('');

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

// Fields that depend on the section of the site: place, contract type, sector.
function sectionFields(category) {
  const c = JOB_CATEGORIES[category];
  const sector = z.string().optional().default('').refine((v) => SECTORS.includes(v) || (!c.sector && !v), 'Choisissez un secteur.');
  const contractType = c.contract ? z.enum(CONTRACT_TYPES, { message: 'Choisissez un type de contrat.' }) : z.any().optional().transform(() => null);
  if (c.place === 'city') return { sector, contractType, location: z.string().refine((v) => CITIES.includes(v), 'Choisissez une ville.') };
  const country = z.string({ message: 'Indiquez le pays.' }).trim().min(2, 'Indiquez le pays.').max(80, 'Pays : 80 caractères maximum.');
  return { sector, contractType, country };
}

const buildSchema = (category) => z.object({
  category: z.any().optional().transform(() => category),
  title: text(3, 120, 'Intitulé du poste'),
  companyName: text(2, 120, "Nom de l'entreprise"),
  ...sectionFields(category),
  salary: optional(80),
  // One description field (missions, profile, benefits), written with the rich text editor:
  // sanitized HTML; plain text (no-JS browsers, imports) is accepted too. Length = visible text.
  description: z.string().max(60000, 'Description trop longue.')
    .transform((v) => (rich.isRich(v) ? rich.sanitize(v) : v.trim()))
    .superRefine((v, ctx) => {
      const n = rich.toText(v).length;
      if (n < 30) ctx.addIssue({ code: 'custom', message: 'Description : 30 caractères minimum.' });
      if (n > 8000) ctx.addIssue({ code: 'custom', message: 'Description : 8000 caractères maximum.' });
    }),
  applyMode: z.enum(['platform', 'email', 'link'], { message: 'Choisissez comment recevoir les candidatures.' }).catch('email'),
  applyEmail: z.string().trim().toLowerCase().max(190).optional().default(''),
  applyUrl: z.string().trim().max(500).optional().default(''),
  deadline: z
    .string()
    .optional()
    .default('')
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Date invalide.')
    .refine((v) => !v || v >= todayUtc(), 'La date limite doit être dans le futur.'),
  text: optional(2000), // optional intro shown above the job card in the feed
  isOfficial: z.string().optional(),
}).superRefine((d, ctx) => {
  if (d.applyMode === 'email') {
    if (!d.applyEmail) ctx.addIssue({ code: 'custom', path: ['applyEmail'], message: "Indiquez l'adresse email qui recevra les candidatures." });
    else if (!z.email().safeParse(d.applyEmail).success) ctx.addIssue({ code: 'custom', path: ['applyEmail'], message: 'Adresse email de candidature invalide.' });
  } else if (d.applyMode === 'link' && !/^https?:\/\/[^\s/$.?#][^\s]*\.[^\s]{2,}$/i.test(d.applyUrl)) {
    ctx.addIssue({ code: 'custom', path: ['applyUrl'], message: 'Indiquez un lien valide, commençant par https://' });
  }
}).transform(({ country, ...d }) => ({ ...d, sector: d.sector || null, location: country || d.location }));

const schemas = Object.fromEntries(JOB_CATEGORY_KEYS.map((k) => [k, buildSchema(k)]));
const jobSchema = {
  // Unknown or missing section: a regular job offer.
  safeParse: (body) => schemas[JOB_CATEGORY_KEYS.includes(body?.category) ? body.category : 'emploi'].safeParse(body),
};

const searchSchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  ville: z.string().optional().default('').transform((v) => (CITIES.includes(v) ? v : '')),
  secteur: z.string().optional().default('').transform((v) => (SECTORS.includes(v) ? v : '')),
  contrat: z.string().optional().default('').transform((v) => (CONTRACT_TYPES.includes(v) ? v : '')),
  page: z.coerce.number().int().min(1).max(100).catch(1).default(1),
});

module.exports = { jobSchema, searchSchema, todayUtc };
