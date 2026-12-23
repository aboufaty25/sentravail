# SenTravail — Le réseau social de l'emploi au Sénégal

Domaine : sentravail.com — monétisé avec Google AdSense.
**Plateforme 100 % emploi** : un réseau social qui reprend les usages de Facebook/LinkedIn (fil, j'aime, commentaires, partages, abonnements, notifications, onglets mobiles) mais où **chaque publication a un type structuré lié à l'emploi**. Pas de publication libre, pas de vidéo.

## Règles pour Claude Code

- Interface en **français**. Code, noms de variables et commentaires en **anglais**.
- Avancer étape par étape. Une étape n'est terminée que lorsque l'application démarre, que c'est **testé dans le navigateur en mobile (375 px)** et sur desktop, que `npm test` passe et que c'est **commité dans git**.
- Mobile d'abord, façon application Facebook Android. Pages légères (3G), images en lazy-loading.
- **Aucun secret dans le code** : tout passe par `.env` ; maintenir `.env.example` à jour.
- Toute action sensible est vérifiée **côté serveur** (rôle, propriété, statut de modération), jamais seulement dans l'interface.
- Écrire des tests Jest + Supertest pour toute règle métier (auth, permissions, candidature, fil, modération, garde-fous).
- Base de données : modifier le modèle **et** ajouter une migration idempotente dans `src/migrations/` (appliquée au démarrage). Ne jamais compter sur `sync({ alter })`.
- CSP stricte : **aucun gestionnaire d'événement en ligne** (`onclick=`, `onsubmit=`…) — utiliser Alpine (`@click`, `x-data @submit`) ou un attribut `data-*` géré dans `public/js/app.js`. Un test le vérifie.
- En-tête `HX-Trigger` : toujours via `hxTrigger(res, payload)` (`src/utils/hx.js`), qui échappe les caractères non Latin-1.
- Hébergement cible : **Hostinger mutualisé** (MySQL, une seule instance Node, pas de ffmpeg). Voir `docs/DEPLOIEMENT.md`.

## Stack

Node.js 20+, Express 5 · EJS rendu serveur + htmx + Alpine.js · Tailwind CSS 3 · **MySQL/MariaDB avec Sequelize** · sessions `express-mysql-session` · bcryptjs · Nodemailer · PDFKit (CV) · Socket.io (notifications, repli long-polling) · helmet, express-rate-limit, zod, CSRF maison (session ou double cookie pour les invités).
Images stockées sur le serveur (`UPLOAD_DIR`, hors du dossier de l'application) ; Cloudinary optionnel.

## Structure

```
src/
  app.js, server.js
  config/        env (zod), db, session, mailer, socket, migrate, constants, postTypes
  models/        User, Post, Job, Application, Reaction, Comment, CommentLike, Save, Follow,
                 Notification, Report, RefItem, BannedTerm, SiteSetting, CvShowcase
  controllers/   publish, post, job, event, application, cv, comment, follow, search,
                 notification, report, verification, admin, seo, page, auth, profile, cvShowcase
  services/      feedRanking, posts, jobs, follows, notifications, moderation, moderationActions,
                 verification, reactions, cv/ (CV PDF), cvStorage, storage, mail, refs, branding, adsConfig, googleConfig, googleIndexing, oauth, jobImport, cvShowcase
  middlewares/   auth, roles, csrf, upload, rateLimit, errors, flash
  config/jobCategories.js  rubriques des annonces (emploi, spontanee, concours, bourse)
  migrations/    001… (idempotentes)
  views/         layouts, partials (postCard, postContent, cards/*, jobCard, applyModal,
                 loginPrompt, scamWarning, adSlot…), pages
public/          css, js (app.js, ads.js), icons, manifest, sw.js, offline.html
tests/           Jest + Supertest
docs/DEPLOIEMENT.md
```

## Rôles

- **Candidat** : profil, CV, publier (directement, sans validation préalable) « Je cherche un emploi », « Événement », « J'ai été recruté ! », postuler, s'abonner, aimer, commenter, partager.
- **Recruteur** : inscription avec le **nom de l'entreprise seulement** (pas de prénom ni de nom : `firstName` = nom de l'entreprise, `lastName` vide, initiales tirées des deux premiers mots) ; tout sauf « Je cherche un emploi » + page entreprise, offres d'emploi, candidatures reçues, demande de badge vérifié.
- **Admin** : tout + offres officielles, modération, vérifications, filtre anti-arnaque, utilisateurs, villes et secteurs.
- **Équipe SenTravail** : tout compte admin s'affiche sous le nom « Équipe SenTravail » (`TEAM_NAME`, accesseurs `firstName`/`lastName` du modèle `User` ; noms réels conservés en base, non modifiables dans le profil) avec l'icône du site comme photo par défaut (`avatar()`). **Chaque membre suit l'équipe** : à l'inscription (classique et Google/Apple), à la nomination d'un admin (`make-admin`, `ADMIN_EMAILS`) et une fois pour les comptes existants (migration 015) — `followTeam()` dans `src/services/follows.js`. Désabonnement possible, jamais réabonné de force. **Le nombre d'abonnés de l'équipe n'est pas affiché** (profil, liste des abonnés, suggestions « Compte officiel SenTravail », `HX-Trigger` sans compteur) ; seuls les admins le voient. Ailleurs, le nombre affiché est toujours le vrai.

## Types de publication (`src/config/postTypes.js`)

« Quoi de neuf ? » ouvre un choix de type ; chaque type a son formulaire, ses champs obligatoires (`src/validators/post.js`) et sa carte reconnaissable (`views/partials/cards/`).

| Type | Qui | Champs | Texte max |
|---|---|---|---|
| Offre d'emploi (`job`) | recruteurs, admin | poste, entreprise, ville, contrat, **une seule description** (missions, profil, avantages), mode de candidature, date limite | 8000 |
| Je cherche un emploi (`job_search`) | candidats | métier, ville, années d'expérience, disponibilité, présentation | 600 |
| Événement emploi (`event`) | tous | type (salon, concours, portes ouvertes, formation), titre, date, ville, lieu, description, affiche facultative | 1500 |
| J'ai été recruté ! (`hired`) | tous | poste obtenu, entreprise facultative, message court | 300 |
| Conseil carrière (`advice`) | comptes vérifiés et admin | titre, conseil | 2000 |
| Partage (`share`) | tous | commentaire facultatif | 280 |

- Commentaires libres, **500 caractères max**, soumis au filtre de contenu.
- **Au maximum une image** par publication (affiche), compressée dans le navigateur, **2 Mo max**. Exception : une offre peut avoir en plus le **logo de l'entreprise** (champ `companyLogo` du formulaire ; pas de logo par défaut pour l'admin, qui publie pour d'autres entreprises).
- **Description d'une offre : éditeur de texte riche** (`partials/richEditor.ejs`, composant Alpine `richEditor` dans `public/js/app.js`) : gras, italique, souligné, titre, sous-titre, listes à puces et numérotées, citation, lien (comptes vérifiés et admin seulement), annuler/rétablir, effacer la mise en forme, « Insérer un plan » (Missions, Profil recherché, Avantages), compteur 8000 caractères ; collage depuis Word/Google Docs nettoyé ; le `<textarea>` reste le champ sans JavaScript. Stockée en **HTML nettoyé côté serveur** (`src/utils/richDescription.js`, `sanitize-html` ; balises permises : p, br, strong, em, u, h2, h3, ul, ol, li, blockquote, a http/https/mailto) à l'enregistrement **et** à l'affichage (`jobDescription()`) ; anciennes offres en texte simple affichées en paragraphes. Longueur, filtre anti-arnaque et règle des liens portent sur le **texte visible + les adresses des liens** (`toText`, `hrefs`) ; extraits et `metaDescription` via `plainText()`. `htmlparser2` forcé en 9.x (`overrides` du package.json) : la v12 n'existe qu'en module ES (Jest, Node 20 < 20.19).
- **Carte d'une offre dans le fil** : un seul bouton « Voir l'offre » (pas de « Postuler » sur la carte : on postule depuis la page de l'offre).
- **Image d'une offre** (`jobs.image`, distincte du logo `companyLogo`) : affichée en grand dans le fil comme une photo Facebook, avec le titre et un court extrait en dessous ; en haut de la page de l'offre ; et comme aperçu de partage (`og:image`, `summary_large_image`). Le partage externe d'une offre pointe toujours vers `/offres/:slug`.
- **Candidature à une offre** (`jobs.applyMode`) : « Sur SenTravail » (`platform`, par défaut pour les recruteurs : candidature reçue directement, sans étape email, gérée dans l'ATS), « Par email » (modal Postuler sur SenTravail, envoi à `applyEmail`) ou « Par lien externe » (`applyUrl`, réservé aux comptes vérifiés et à l'admin, vérifié côté serveur ; « Postuler » ouvre le lien, pas de candidature sur le site). Aucun email pré-rempli pour l'admin ; celui du compte pour un recruteur.
- Les anciennes publications libres (`text`/`photo`) restent en base mais sont masquées.

## Garde-fous (`src/services/moderation.js`)

- **Pas de modération a priori** : tous les comptes, nouveaux compris, publient directement. Seuls le filtre anti-arnaque et les signalements envoient un contenu en modération.
- **Affichage du badge** : rosette bleue avec coche blanche, façon Facebook — toujours via `verifiedBadge(taille)` (`src/utils/viewHelpers.js`), jamais une simple coche.
- **Badge vérifié (recruteurs)** : demande avec NINEA, RCCM ou email professionnel (Gmail, Yahoo, Hotmail… refusés ; propriété confirmée par lien), validation par l'admin.
- **Filtre anti-arnaque** : publication, offre (création et modification), partage ou commentaire contenant un terme interdit (« frais de dossier », « paiement », « payer », « investissement », « argent facile », « Wave », « Orange Money », « dépôt »…) → bloqué et envoyé en modération. Liste modifiable dans l'administration (`/admin/filtre`), comparaison sans accents ni majuscules, mots entiers.
- Message **« Un vrai recruteur ne demande jamais d'argent »** sur chaque page d'offre et dans le modal Postuler.
- **Limites** : 1 « Je cherche un emploi » par jour et par utilisateur ; liens externes interdits aux comptes non vérifiés (les adresses email restent autorisées) ; longueur maximale par type.
- **Signalements** : à partir de **3** (`REPORT_AUTOHIDE`), la publication ou le commentaire est masqué en attendant la décision de l'admin.
- **Administration** : file de modération `/admin/moderation` avec 2 onglets — Bloqués par le filtre, Signalés — plus `/admin/verifications` et `/admin/filtre`.

## Profils : photo et couverture

- `POST /parametres/photo` et `/parametres/couverture` (champ `image`, `action=remove` pour retirer) ; boutons appareil photo sur le profil (propriétaire seulement) et rubrique « Photos » dans `/parametres/profil`. Recadrage et compression dans le navigateur (`input[data-crop="avatar|cover"]` : carré 480 px, 3:1 1500×500, JPEG), puis envoi automatique.
- Pour un recruteur, la photo de profil est le **logo de l'entreprise** (copié dans `companyLogo`, repris par les nouvelles offres). Une ancienne image n'est supprimée du disque que si aucune offre ni aucun compte ne l'utilise encore.

## Apparence (`/admin/apparence`, `src/services/branding.js`)

- L'admin change le **logo** (en-tête, connexion/inscription ; PNG conservé pour la transparence), l'**icône de l'application** (favicon + écran d'accueil ; recadrée au carré en PNG 512 et 192 px dans le navigateur) et l'**image de partage par défaut** (`og:image`). « Rétablir l'original » revient aux fichiers de `public/icons/`.
- Fichiers servis avec `Cache-Control: no-transform` (le CDN de Hostinger ne doit pas les convertir en WebP : icône iPhone, aperçus WhatsApp/Facebook) ; `/favicon.ico` redirige vers l'icône actuelle ; **liens publics stables** `/logo` (ou `/logo-sentravail`) → logo actuel et `/icone` → icône 512 px (redirection 302, à donner aux partenaires) ; le service worker ne met jamais en cache le manifeste ni `/favicon.ico`. Après un changement, les anciennes images peuvent rester dans les caches extérieurs (onglet du navigateur, application installée, aperçus Facebook/WhatsApp, Google).
- Valeurs dans la table `site_settings`, gardées en mémoire et exposées aux vues dans `brand` ; le manifeste PWA est généré par la route `/manifest.webmanifest`. Ne pas coder en dur `/icons/logo.svg` ou `/icons/icon-192.png` dans les vues : utiliser `brand.*`.

## Design du site (décembre 2026, inspiré de jobsenegal.com à la demande du propriétaire)

- **Mise en page de jobsenegal.com, identité SenTravail** : bleu nuit `brand-600` (#141b66), fond `page` (#f5f6fb), orange « Premium », police **Plus Jakarta Sans** hébergée sur le site (`/vendor/fonts`). Ne jamais reprendre le logo, les textes, les images ni les chiffres d'un autre site ; ne pas afficher de nombre d'abonnés inventé.
- **En-tête** (`partials/navbar.ejs`) : logo, liens texte Accueil · Emploi ▾ (Offres d'emploi, Stages, Emploi spontané) · Concours · Bourses · Communauté, recherche, « Publier une offre », Connexion (ou notifications + compte). Mobile : logo, recherche, menu latéral et rangée de pastilles. **Pied de page** bleu nuit (`partials/footer.ejs`) sur toutes les pages du site, sauf connexion/inscription et lecteur de CV.
- **Accueil `/`** (`pages/home.ejs`) : bandeau de recherche **sur fond clair** avec liste déroulante des catégories, **sur une seule ligne, mobile compris** (`/offres?rubrique=`, redirige vers la bonne rubrique ; pas de cases de rubriques dessous), offres Premium (= offres « À la une ») en slider, Offres d'emploi (12, avec sous-rubriques Stages, CDI…), **Vitrine des CV juste après**, Emploi spontané, Concours, Bourses, Événements, Conseils carrière. **Pas de bloc « réseau social »** (retiré à la demande du propriétaire). Une rubrique vide n'apparaît pas aux visiteurs ; l'admin y voit un cadre « Publier une annonce » (`partials/tileSection.ejs`).
- **Rubriques** (`jobs.category`, `src/config/jobCategories.js`, migration 019) : `emploi` `/offres` (**Stages = sous-catégorie**, contrat « Stage »), `spontanee` `/emploi-spontane`, `concours` `/concours` (avec les événements de type concours à venir), `bourse` `/bourses`. **Pas d'« Emplois Afrique » ni d'« Immigration »** (choix du propriétaire). Contrat obligatoire pour l'emploi seulement, secteur pour emploi et spontané, **pays** au lieu de la ville pour bourse. Bourse : comptes vérifiés et admin seulement (`canUseCategory`, vérifié côté serveur). `contractType` et `sector` peuvent donc être vides. `JobPosting` et API d'indexation : rubrique emploi uniquement. Une recherche `?q=` sur `/offres` couvre toutes les rubriques.
- **Admin des offres** `/admin/offres` (`partials/admin/jobRow.ejs`, aussi sur le tableau de bord) : toutes les annonces, onglets En ligne / Premium / À examiner / Expirées / Masquées, recherche, rubrique ; Premium pour 7 à 90 jours, +7 jours, retirer, masquer, remettre en ligne, changer de rubrique, supprimer, seul ou par lot (`POST /admin/offres/actions`).
- **Le fil social est sur `/communaute`** (`pages/community.ejs`, pages suivantes par `/fil`) ; après une publication, retour à `/communaute?nouveau=`.
- **Carte de grille unique** : `partials/tile.ejs` (offre, événement, conseil). Badge vérifié seulement quand un recruteur vérifié publie pour sa propre entreprise. Colonne de droite des listes et des offres : `partials/premiumSidebar.ejs`. `/offres` : grille avec pagination numérotée (12 par page).
- `fluid: true` dans `res.render` : la page gère elle-même sa largeur ; sinon trois colonnes, ou `wide`.

## Pas de vidéo

Aucun réel, aucun upload vidéo : ni onglet, ni route, ni modèle, ni code front. Ne pas réintroduire.

## Accès ouvert (important pour AdSense et le SEO)

- **Consultable sans compte et indexable** : accueil, fil (`/communaute`), offres, pages offre complètes, profils, événements, recherche, pages de publication.
- **Même interface pour tous** : un visiteur voit ce que voit un membre (menu, « Publier une offre », « Quoi de neuf ? », colonnes latérales, suggestions ; seule la cloche de l'en-tête est réservée aux membres, les notifications restent dans le menu). Seuls les boutons réservés changent de comportement : ils ouvrent la fenêtre de connexion. Utiliser `loginAttr(currentUser, message)` et `guestAvatar()` (`src/utils/viewHelpers.js`) plutôt que des variantes « invité » de la page.
- **Connexion obligatoire** pour : publier, commenter, aimer, partager dans son fil, s'abonner, enregistrer, signaler, créer un CV. Côté visiteur, ces boutons portent `data-login="message"` et ouvrent la fenêtre « Connectez-vous pour continuer » (Se connecter / Créer un compte) ; après connexion ou inscription, retour à la page d'origine via `?retour=` (chemins du site uniquement, `src/utils/returnTo.js`). Côté serveur, `requireAuth` répond 401 + `require-login` aux actions htmx et redirige les pages vers `/connexion?retour=…`.
- Le partage externe (WhatsApp, Facebook, copier le lien) reste ouvert à tous.

## Navigateur interne TikTok (`src/utils/inAppBrowser.js`, `partials/inAppGuide.ejs`)

- Détecté **côté serveur** par le User-Agent (`BytedanceWebview`, `musical_ly`, `trill_`…) → `res.locals.inApp` ; les pages HTML sont `private, no-cache`, donc sans risque de cache partagé.
- Une fenêtre plein écran s'ouvre d'elle-même (toutes les pages, connexion et inscription comprises) : flèche vers les ••• en haut à droite, étapes « Touchez les ••• » puis « Ouvrir dans le navigateur », **« Ouvrir dans Chrome »** sur Android (lien `intent://`), « Copier le lien direct du site » (repli `execCommand` puis `prompt`), « Continuer dans TikTok » (masquée pour la visite, `sessionStorage`). Composant Alpine `inAppGuide` dans `public/js/app.js`.

## Connexion Google / Apple (`src/services/oauth.js`, `src/controllers/oauthController.js`)

- OpenID Connect : `/auth/:provider` → fournisseur → `/auth/:provider/callback`. Google : code d'autorisation échangé contre le jeton. **Apple : flux hybride `code id_token` en POST `form_post`** (exempté du CSRF, protégé par l'état signé) : le jeton d'identité est **vérifié avec les clés publiques d'Apple** (RS256, `appleid.apple.com/auth/keys`, mises en cache 1 h) ; **seule variable : `APPLE_CLIENT_ID`** (Services ID), pas de clé `.p8`. État, nonce et `retour` dans le cookie signé `st_oauth` (10 min, SameSite=None en https). Le jeton d'identité est vérifié (émetteur, audience, expiration, nonce).
- Compte connu (`googleId` / `appleId`) → connecté ; email **vérifié** d'un compte existant → rattaché ; sinon `/inscription/finaliser` : choix **Candidat / Recruteur** (jamais admin ; entreprise obligatoire pour un recruteur), CGU, puis création (mot de passe aléatoire : « Mot de passe oublié » permet d'en définir un). Le profil choisi sur `/inscription` est transmis (`?role=`).
- Boutons affichés seulement si les variables `GOOGLE_*` / `APPLE_*` sont remplies (`docs/DEPLOIEMENT.md`). Le flux démarre toujours sur l'hôte de `APP_URL` (www ↔ sans www) pour retrouver le cookie d'état. **Diagnostic dans `/admin/google`** : état des boutons, Return URL et domaine à déclarer, dernière erreur (`oauth.lastError.<fournisseur>` dans `site_settings`, avec explication ; jamais de secret), effacée après une connexion réussie. Comptes suspendus refusés comme pour la connexion classique.

## Candidature (fonctionnalité centrale)

1. « Voir l'offre » → `/offres/:slug` (données structurées `JobPosting`, bouton « Postuler » fixe sur mobile).
2. « Postuler » ouvre un modal, **possible sans inscription** : nom, prénom, email, téléphone, message, import du CV (PDF/Word, 5 Mo). Connecté : champs pré-remplis et CV du profil proposé. « Créer mon CV » demande la connexion puis revient au modal.
3. Envoi : candidature enregistrée, messagerie ouverte en `mailto:` avec un lien de CV signé (90 jours), puis « Avez-vous bien envoyé l'email ? » (Oui / Réessayer / Envoyer via SenTravail avec le CV en pièce jointe).
4. Sans compte : proposition discrète « Créez un compte pour suivre vos candidatures », jamais imposée.
5. Anti-spam : champ piège invisible (`website`) et limites par IP (6/heure, 20/jour pour les visiteurs).
6. CV stockés hors du dossier public, téléchargeables uniquement par lien signé.

## Créateur de CV (`/cv/creer`, `src/services/cv/`)

- **7 modèles** (`src/config/cvTemplates.js`) : Rubis, Terracotta, Classique, Émeraude, Encadré, Prune, Horizon ; options : couleur (palette ou libre), police (Inter, Lora, mixte, intégrées en sous-ensemble), photo oui/non, niveaux oui/non, **ordre des rubriques**. Rubriques : coordonnées (adresse, nationalité, site, permis), titre, profil, expériences, formation, compétences (niveau 0-5), langues, qualités, centres d'intérêt, certificats, rubrique libre.
- **Rendu unique PDFKit** (`templates/*.js` + `layout.js`) : colonnes `Flow` avec **sauts de page automatiques** (en-tête d'entrée gardé avec sa 1ʳᵉ ligne, rubriques courtes non coupées, fond/colonnes redessinés à chaque page). Polices WOFF converties en TTF une fois en mémoire (~0,1 s par CV).
- **Aperçu en direct = le vrai PDF** : `POST /cv/apercu` (souple, rien n'est stocké, limité) affiché avec **pdf.js** (`/vendor/pdfjs/`, chargé à la demande) ; ordinateur : colonne à droite ; mobile : vignette en direct dans la barre du bas + aperçu plein écran. Brouillon dans `localStorage`.
- **Téléchargement en un clic** : `POST /cv/creer` (strict, `src/validators/cv.js`) enregistre le CV (`users.cvBuilt`, format normalisé par `normalize.js`, anciens CV compris), le rend CV de candidature et déclenche le téléchargement.
- Vignettes des modèles : `public/img/cv/*.jpg`, régénérées par `npm run cv:thumbs` (développement, Playwright).

## Vitrine des CV (slider) et gestion des CV (`/admin/cv`, `src/services/cvShowcase.js`)

- **Slider** (`partials/cvReels.ejs`) : grand panneau « Talents à découvrir » ; cartes qui défilent de côté (glisser sur mobile, flèches sur ordinateur) avec photo, nom, métier, 1ʳᵉ page du CV, ville, vues et « Voir le CV » — **rien n'est posé sur le CV**. Au-dessus, deux boutons : « Créer un CV » (`/cv/creer`) et « Importer un CV » (envoi direct à `/cv/importer`, retour à la page via `retour`). Placé **sur la page d'accueil**, **en haut du fil de la communauté, avant la 1ʳᵉ offre** (`pages/community.ejs`, pas dans les pages suivantes du défilement), et **en bas de chaque page offre**. Ce sont des **images de CV, jamais de la vidéo** (la règle « Pas de vidéo » reste valable).
- **Lecteur plein écran** `/cv/vitrine?id=` (layout `bare`, `noindex`) : un CV par écran, défilement vertical aimanté ; la page du CV en haut, sans rien par-dessus, puis photo, nom, métier · ville et une rangée de boutons (Voir le CV, Profil, Partager, vues) ; flèches et clavier sur ordinateur. PDF public `/cv/vitrine/:id/cv.pdf` seulement tant que le CV est affiché.
- **Pas d'accord préalable** (choix du propriétaire, annoncé dans les **Conditions** et la **Confidentialité**, ancres `#vitrine`, et rappelé au créateur de CV et à l'import) : l'admin peut afficher **tout CV créé ou importé** sur le site. **Droit de refus** vérifié côté serveur : case « Ne pas afficher mon CV dans la vitrine des CV » dans `/parametres/profil` (`users.cvShowcaseRefused`, migration 017 ; l'ancienne colonne `cvShowcase` n'est plus utilisée) : cochée, le CV est retiré aussitôt et ne peut plus être ajouté ; compte suspendu jamais affiché. **Coordonnées réservées aux recruteurs vérifiés** (admin, ou recruteur avec le badge vérifié `isVerified`, compte non suspendu : `seesContacts`, vérifié côté serveur) : CV créé sur le site → copie publique **sans email, téléphone, adresse ni site** (`maskCv`, `/cv/vitrine/:id/cv.pdf`) ; PDF importé ou ajouté par l'admin → **jamais servi au public** (404), seulement ses images ; le CV complet est sur `/cv/vitrine/:id/complet` (recruteurs vérifiés et admins ; CV actuel du membre pour un CV créé, PDF d'origine sinon).
- **Admin** `/admin/cv` : onglets **Vitrine** (ordre ↑↓, afficher/masquer, mettre à jour, retirer, ajout d'un PDF), **Créés sur le site** (tous les CV du créateur, téléchargement, état du consentement, « Ajouter à la vitrine ») et **Importés** (CV des profils et des candidatures, téléchargement par lien signé). Table `cv_showcase` (PDF en stockage privé `cvKey`, miniatures publiques).
- **Miniatures** : l'hébergement ne peut pas convertir un PDF en image ; la page admin les génère dans le navigateur avec pdf.js (`[data-cv-thumb]`, 320 px pour les cartes, 960 px pour le lecteur) **en recouvrant chaque ligne qui contient un email, un numéro (8 chiffres ou plus) ou un lien**, et les envoie à `/admin/cv/vitrine/:id/images` avec `masked=1` (`cv_showcase.masked`, migration 018). Une image non masquée d'un PDF importé n'est jamais montrée au public (`publicImages`) ; elle est refaite à la prochaine ouverture de la page admin. Liste du slider en cache 60 s (`slider()`), 20 CV au maximum.

## Recrutement sur la plateforme (ATS)

- Étapes d'une candidature (`Application.status`) : `confirmed_sent` (nouvelle) → `viewed` (à examiner) → `shortlisted` → `interview` → `offer` → `hired`, ou `rejected` à tout moment (`opened_mail` = email pas encore confirmé, hors pipeline).
- **Recruteur** : `/mes-offres` = tableau de recrutement (offres, candidatures, entretiens, embauches) ; `/mes-offres/:slug/candidatures` = tableau Kanban 6 colonnes sur ordinateur, filtres par étape sur mobile, changement d'étape par liste déroulante ; `/candidatures/:id` = fiche avec progression, boutons d'étape, planification d'entretien (date, lieu ou lien), **notes privées** (`recruiterNote`, jamais montrées au candidat). Propriétaire de l'offre ou admin uniquement (vérifié côté serveur).
- **Candidat** : `/mes-candidatures` = résumé + barre de progression par candidature, détails de l'entretien, « Partager la bonne nouvelle » une fois embauché.
- **Admin** : rubrique « Recrutement sur la plateforme » du tableau de bord (`/admin`) et page `/admin/candidatures` (`src/services/atsStats.js`) : candidatures par étape, 7 et 30 jours, SenTravail / email, entretiens à venir, embauches, taux de réponse des recruteurs, offres les plus demandées ; liste de toutes les candidatures filtrable (étape, mode, recherche) avec accès aux fiches et aux tableaux.
- Notification (dans l'application + email) au candidat à chaque étape importante, y compris pour les candidats sans compte (par email) ; le recruteur reçoit un email pour chaque candidature « Sur SenTravail ».

## Fil d'actualité

- En haut du fil : **les offres ouvertes publiées par un admin et les offres « À la une » (mise en avant approuvée par l'admin), mélangées et triées par date de publication, de la plus récente à la plus ancienne**, puis le fil classé (`pinnedJobs` dans `src/services/posts.js`). La page `/offres` suit le même ordre.
- **Toutes les offres sont visibles par tous dès leur publication** (approuvées automatiquement). Chaque offre de recruteur est **automatiquement proposée à l'admin pour la mise à la une** (`featureStatus: 'pending'`, plus de case à cocher) ; l'admin approuve ou refuse dans `/admin/offres?etat=demandes`.
- Puis tri par score : `engagement = likes×1 + comments×3 + shares×5 + saves×2 + views×0.05`, `score = (engagement + 1) / (heures + 2)^1.5`, bonus ×1.5 si l'auteur est suivi, ×1.3 si l'offre/la recherche/l'événement correspond à la ville ou au secteur du lecteur. Recalcul à chaque interaction et toutes les 15 min.
- Visibilité : « Mon réseau » = abonnés seulement ; publications en modération visibles seulement par l'auteur et l'admin.

## AdSense

- Réglages dans l'administration (`/admin/publicites`, `src/services/adsConfig.js`, table `site_settings`, `.env` en repli) : identifiant éditeur, bloc par défaut, bloc par emplacement, interrupteur marche/arrêt. Valeurs initiales de sentravail.com insérées par la migration 013.
- **Un seul bloc manuel par page, en haut** (choix du propriétaire ; ne pas en ajouter) : page d'accueil **entre Premium et Offres d'emploi** ; fil de la communauté **après la 1ʳᵉ offre d'emploi** uniquement (compteur `?offers=` transmis aux pages suivantes du défilement, qui n'en ajoutent jamais) ; page offre **sous le titre** (`jobTop`). Plus de bloc dans les colonnes latérales ni en bas de la page offre. Tout le reste est laissé aux **annonces automatiques** d'AdSense (même script, activées depuis le compte AdSense).
- **Chargement** (`public/js/ads.js`) : **aucun chargement différé** (pas d'IntersectionObserver, ne pas en réintroduire) : chaque bloc est demandé dès qu'il est dans la page (au chargement, ou à l'arrivée d'une page du fil en défilement infini), jamais dans une colonne masquée ; la balise `<ins>` n'est créée qu'au moment de la demande (`adsbygoogle.push()` remplit la **première** `<ins>` vide de la page : n'en jamais écrire dans le HTML) ; le bloc reste sans cadre, sans libellé ni marge (`.ad-unit`, l'`<ins>` vide fait 0 px) jusqu'à ce que Google le remplisse ; **ne jamais limiter sa hauteur ni le couper** (`max-height`, `overflow: hidden`, y compris sur la carte) : Google refuse alors de dimensionner l'annonce, surtout sur mobile (pleine largeur) (`data-ad-status="filled"` → `.ad-filled`) ; non rempli ou bloqué, il disparaît. Préconnexion aux domaines Google dans `head.ejs`.
- Jamais sur : connexion, inscription, formulaires de publication, modal de candidature, créateur de CV, administration, pages d'erreur.
- **Pas de bandeau cookies** : les annonces se chargent directement (choix du propriétaire). Les visiteurs d'Europe/Royaume-Uni passent par le message de consentement de Google, à activer dans AdSense (Confidentialité et messages → RGPD). La page Confidentialité explique les cookies publicitaires.
- `/ads.txt` généré depuis l'identifiant éditeur (admin ou `ADSENSE_CLIENT_ID`). Pages obligatoires : À propos, Contact, Confidentialité, Conditions.

## Google Analytics et Search Console (`/admin/google`, `src/services/googleConfig.js`)

- **GA4** : ID de mesure (`G-…`) saisi dans l'admin (`.env` `GA_MEASUREMENT_ID` en repli) ; chargé par `public/js/analytics.js` (pas de script en ligne, CSP), jamais sur `/admin`. Événements : `sign_up` et `login` (mis en file côté serveur avec `queueEvent(req, …)` de `src/utils/analytics.js`, envoyés à la page suivante), `generate_lead` à chaque candidature envoyée (`window.stTrack`), plus la mesure améliorée de GA (clics sortants, recherche `?q=`). Propriété utilisateur `role`.
- **Google for Jobs** : données `JobPosting` (description HTML, `baseSalary` déduit du texte du salaire, `identifier`, `addressRegion`, image) sur `/offres/:slug`, **absentes si l'offre est expirée ou masquée**. **API d'indexation** (`src/services/googleIndexing.js`, compte de service : `GOOGLE_INDEXING_KEY_FILE` ou `GOOGLE_INDEXING_CLIENT_EMAIL` + `GOOGLE_INDEXING_PRIVATE_KEY`, jamais dans le code ni la base) : `URL_UPDATED` à la publication, modification, approbation, restauration ; `URL_DELETED` à la suppression, au refus, au masquage (filtre, signalements) ; offres expirées renvoyées une fois par jour (`indexing.lastSweep`). Envois en arrière-plan, jamais bloquants. `/admin/google` : état, historique, envoi groupé des offres ouvertes (180 max, quota 200/jour).
- **Search Console** : balise `google-site-verification` (collée entière ou code seul) ajoutée à la page d'accueil ; sitemap `/sitemap.xml` à déclarer dans Search Console.

## Commandes

- `npm run dev` : développement (nodemon + Tailwind en watch)
- `npm run build` puis `npm start` : production
- `npm test` : tests (base `DB_NAME_TEST`, vidée à chaque exécution)
- `npm run seed` : données de démonstration (refuse de tourner en production)
- `npm run make-admin -- email` : nommer un administrateur (ou variable `ADMIN_EMAILS`, appliquée au démarrage aux comptes existants)
- `npm run set-password -- email` : changer le mot de passe d'un compte (saisi au clavier, déconnecte ses sessions)
- `npm run scores` : recalcul des scores du fil
- `npm run cv:thumbs` : régénère les vignettes des modèles de CV (application démarrée)
- `npm run import-jobs -- fichier.json [email-admin]` : publier des offres préparées en JSON sous un compte admin. Les fichiers de `data/imports/` sont aussi importés **automatiquement une seule fois** au démarrage (repère `import:<fichier>` dans `site_settings` ; offres déjà présentes ou clôturées ignorées ; publiées « validées par l'admin », visibles dans le fil, sans être mises à la une). Un fichier peut aussi contenir `advice` : des conseils carrière (titre + texte ≤ 2000 caractères), pour une information qui n'est pas une offre (ex. programme de travail à l'étranger).
