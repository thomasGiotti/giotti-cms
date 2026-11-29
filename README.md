# @giotti/cms

Mini-CMS de Giotti Studio pour les sites Astro.

- **Édition visuelle** : le client modifie la vraie page, en place (textes, textes riches, images, blocs).
- **Pas de base de données** : le contenu est un fichier JSON par page dans `src/content/`, les images vont dans `src/assets/cms/`.
- **Publication = un commit GitHub** : Vercel redéploie, et le site public reste 100 % statique, sans JavaScript ajouté.

Seules `/admin`, `/auth/*` et `/api/cms/*` tournent en fonctions serveur.

Pour aller plus loin :
- [docs/securite.md](docs/securite.md) : checklist de mise en production et limitation de requêtes (Vercel, Cloudflare).
- [docs/auth-oauth.md](docs/auth-oauth.md) : remplacer l'identifiant / mot de passe par une connexion OAuth.

---

## Démarrage rapide : ce qu'il faut faire pour que ça marche

### A. En local (2 minutes)

```bash
npm install
npm run dev                 # http://localhost:4322/admin → admin / admin
```

Rien à configurer : sans variables d'environnement, « Publier » écrit directement dans les fichiers du projet. Pour annuler un test : `git checkout src/content && rm -rf src/assets/cms`.

### B. En ligne, sur un site déjà branché (cas de Kalon Nodoz)

Le code est prêt. Il reste à créer le dépôt, les secrets et le projet Vercel, dans cet ordre :

1. **Dépôt GitHub** : créez un dépôt **privé**, puis poussez le code.
   ```bash
   git remote add origin git@github.com:<proprietaire>/<depot>.git
   git push -u origin cms
   ```
   Une fois la branche `cms` validée, fusionnez-la dans `main` : c'est `main` que Vercel déploiera en production.
2. **Mot de passe** : générez le hash, puis gardez le mot de passe en clair dans un gestionnaire de mots de passe.
   ```bash
   npm run cms:hash            # → ADMIN_PASSWORD_HASH=scrypt:…
   ```
3. **Secret de session** :
   ```bash
   openssl rand -base64 48     # → SESSION_SECRET
   ```
4. **Token GitHub** : un token fine-grained, limité à ce dépôt, avec la seule permission *Contents : Read and write* ([§ 3.2](#32-créer-le-token-github)).
5. **Projet Vercel** : *Add New → Project*, puis importez le dépôt. Le framework Astro est détecté tout seul.
6. **Variables d'environnement** : dans *Settings → Environment Variables*, cochez **Production** uniquement :

   | Variable | Valeur |
   | --- | --- |
   | `ADMIN_USER` | l'identifiant du client, ex. `marie` |
   | `ADMIN_PASSWORD_HASH` | le résultat de l'étape 2 (cocher *Sensitive*) |
   | `SESSION_SECRET` | le résultat de l'étape 3 (cocher *Sensitive*) |
   | `GITHUB_TOKEN` | le token de l'étape 4 (cocher *Sensitive*) |
   | `GITHUB_REPO` | `<proprietaire>/<depot>` |
   | `CMS_BRANCH` | `main`, la branche de production de Vercel |

7. **Déployer** : *Deployments → Redeploy*. Si une variable manque ou est trop faible, le build échoue et indique laquelle.
8. **Pare-feu** : ajoutez la règle de limitation de requêtes. Sur Hobby, une seule règle suffit ([docs/securite.md](docs/securite.md#vercel--plan-hobby)).
9. **Tester** :
   - ouvrez `https://<site>/admin` et connectez-vous ;
   - modifiez un texte, puis cliquez sur « Publier » ;
   - un commit `cms: publication…` doit apparaître sur GitHub, et le site doit être à jour une à deux minutes plus tard.
10. **Vérifier** : déroulez la checklist de [docs/securite.md](docs/securite.md#1-checklist-de-mise-en-production).

Si ça ne marche pas :

| Symptôme | Cause probable |
| --- | --- |
| Le build Vercel échoue : « Configuration CMS invalide » | Une variable manque ou est faible. Le message dit laquelle. |
| `/admin` affiche « CMS indisponible » (503) | Les variables ne sont pas définies pour cet environnement (une Preview, par exemple), ou le projet n'a pas été redéployé après leur ajout. |
| « Identifiant ou mot de passe incorrect » avec les bons identifiants | Le hash ne correspond pas au mot de passe. Regénérez-le, puis vérifiez qu'il a été collé en entier, sans espace ni guillemet. |
| L'éditeur ne s'ouvre pas, ou la publication échoue avec « Erreur interne » ou « Contenu introuvable » | Le token a expiré, ou n'a pas accès au dépôt, ou n'a pas *Contents : write*, ou `GITHUB_REPO` ou `CMS_BRANCH` est faux, ou la branche est protégée. Le détail est dans les logs Vercel (*Logs*, filtre `giotti-cms`). |
| « Le contenu a été modifié entre-temps » | Quelqu'un a publié depuis l'ouverture de l'éditeur. Rechargez la page : le brouillon est proposé à la restauration. |
| La publication est faite mais le site n'a pas changé | Le déploiement Vercel est en cours ou a échoué. Regardez *Deployments*. |

### C. Sur un nouveau site

Suivez le [§ 1](#1-installer-sur-un-nouveau-site) pour brancher le CMS, puis le [§ 2](#2-adapter-au-design-du-site) pour l'adapter au design, et enfin les étapes B ci-dessus.

---

## 1. Installer sur un nouveau site

Prérequis : Astro ≥ 7, Node ≥ 22.18, un adapter serveur (`@astrojs/vercel` en général).

### 1.1 Ajouter le paquet

Le paquet est un dépôt git indépendant. On l'intègre comme sous-module dans chaque site :

```bash
git submodule add https://github.com/thomasGiotti/giotti-cms.git packages/giotti-cms
```

Puis dans `package.json` du site :

```jsonc
// package.json du site
{
  "workspaces": ["packages/*"],
  "scripts": { "cms:hash": "node packages/giotti-cms/bin/hash-password.mjs" },
  "dependencies": { "@giotti/cms": "*" }
}
```

```bash
npm install @astrojs/vercel @astrojs/react react react-dom
npm install
```

**Mettre à jour le CMS** dans un site existant :

```bash
git submodule update --remote packages/giotti-cms
git add packages/giotti-cms && git commit -m "chore: update giotti-cms"
```

**Vercel** : avec un dépôt `giotti-cms` public, les sous-modules sont clonés automatiquement. Avec un dépôt privé, activez *Clone submodules* dans les settings du projet Vercel et ajoutez la clé de déploiement fournie au dépôt `giotti-cms`.

`@astrojs/react` est ajouté automatiquement par le CMS si le site ne l'a pas déjà dans ses intégrations.

### 1.2 `astro.config.mjs`

```js
import { defineConfig } from "astro/config";
import vercel from "@astrojs/vercel";
import giottiCms from "@giotti/cms";

export default defineConfig({
  site: "https://exemple.fr",
  adapter: vercel(), // les pages publiques restent prérendues
  integrations: [
    giottiCms({
      pages: {
        accueil: { label: "Accueil", file: "src/content/pages/accueil.json", url: "/" },
      },
      // Facultatif, voir § 2 :
      // blocks: "./src/cms/blocks.ts",
      // layout: "./src/layouts/Canvas.astro",
      // frame: "./src/cms/frame/Frame.tsx",
      // editorStyles: "./src/cms/editor.css",
    }),
  ],
});
```

### 1.3 Collection de contenu (`src/content.config.ts`)

```ts
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { pageFileSchema } from "@giotti/cms/schema";

const pages = defineCollection({
  loader: glob({ pattern: "*.json", base: "./src/content/pages" }),
  schema: pageFileSchema,
});

export const collections = { pages };
```

### 1.4 Premier contenu (`src/content/pages/accueil.json`)

```json
{
  "meta": { "title": "Accueil", "description": "Description pour les moteurs de recherche." },
  "blocks": [
    { "id": "hero000001", "type": "hero", "data": { "title": "Bienvenue" } }
  ]
}
```

L'`id` d'un bloc fait 6 à 24 caractères, en minuscules et chiffres. Les blocs ajoutés depuis l'éditeur reçoivent un `id` automatiquement.

### 1.5 La page publique (`src/pages/index.astro`)

```astro
---
import BlocksRenderer from "@giotti/cms/BlocksRenderer.astro";
import Base from "../layouts/Base.astro";
import page from "../content/pages/accueil.json";
---
<Base title={page.meta?.title} description={page.meta?.description}>
  <BlocksRenderer page="accueil" />
</Base>
```

`BlocksRenderer` valide la page au build : un contenu invalide ou une image introuvable **fait échouer le build**, ce qui évite de déployer un site cassé.

### 1.6 Tester

```bash
npm run dev            # http://localhost:4321/admin → admin / admin
```

En local, sans variables d'environnement :
- les identifiants sont `admin` / `admin`, acceptés **uniquement sur localhost** (refusés via un tunnel ngrok, par exemple) ;
- « Publier » écrit directement dans les fichiers du projet, sans GitHub ;
- les sessions sont perdues à chaque redémarrage du serveur.

Pour tester la publication GitHub en local, renseignez `GITHUB_TOKEN`, `GITHUB_REPO` et `CMS_BRANCH` dans `.env`, de préférence sur une branche de test.

---

## 2. Adapter au design du site

### Options de `giottiCms({...})`

| Option | Défaut | Rôle |
| --- | --- | --- |
| `pages` | (obligatoire) | `id → { label, file, url, entries? }`. `file` doit être un `.json` sous `src/content/`. Une page dynamique a un segment entre crochets (`/vins/[slug]`) et `entries` : une page par élément d'une liste de données (voir « Toutes les pages modifiables »). |
| `blocks` | blocs par défaut | Module dont l'export par défaut est le registre des blocs du site. |
| `structure` | `"locked"` | Ce que le client peut changer : voir « Ce que le client peut modifier » ci-dessous. `"editable"` lui permet aussi d'ajouter, déplacer et supprimer des blocs. |
| `data` | aucun | Module dont l'export par défaut est le registre des **informations du site** (voir plus bas). |
| `layout` | gabarit nu | Document Astro de l'aperçu dans l'éditeur : le `<head>` et le CSS global du site, **sans** en-tête ni pied de page. Il reçoit `title`. |
| `frame` | aucun | Composant React autour du contenu dans l'éditeur, en général l'en-tête et le pied de page du site : `({ route, children })`. |
| `editorStyles` | aucun | CSS chargé **seulement** dans l'éditeur, par exemple pour neutraliser les animations d'apparition au défilement. |
| `imagesDir` | `src/assets/cms` | Dossier des images envoyées. Il doit être sous `src/assets/`. |
| `maxImageBytes` | 3 Mo | Poids maximum d'une image, après recompression dans le navigateur. Plafonné à 4 Mo. |
| `images` | `widths: [480, 800, 1200, 1600, 2200]`, `formats: ["avif", "webp"]` | Variantes responsives générées au build. |
| `pdf` | aucun | Pages prérendues imprimées en PDF par Chrome à la fin du build : une liste (`["/plaquette"]`) ou `true` (toutes les pages qui portent `<meta name="giotti:pdf">`). Voir « PDF au build » ci-dessous. |
| `tools` | aucun | Outils d'administration propres au site, listés sur `/admin` : `[{ label, description?, href: "/admin/…" }]`. Voir « Outils du site » ci-dessous. |

### Les blocs

Un bloc combine un **schéma Zod** (ce qui est éditable et ses limites), des **valeurs par défaut** et un **composant React**. Ce composant est rendu en HTML statique sur le site, et en mode éditable dans l'admin.

Les trois blocs fournis (`hero`, `text-image`, `gallery`) ont des schémas génériques. Le plus rapide pour un nouveau site est de **garder leurs schémas et de remplacer seulement les composants** :

```ts
// src/cms/blocks.ts
import { defineBlock, heroSchema, type BlockRegistry } from "@giotti/cms/blocks";
import { Hero } from "./blocks/Hero.tsx";

const blocks: BlockRegistry = {
  hero: defineBlock({ type: "hero", label: "En-tête", schema: heroSchema, defaults: () => ({ title: "Titre" }), component: Hero }),
};
export default blocks;
```

```tsx
// src/cms/blocks/Hero.tsx
import { Editable, type BlockProps } from "@giotti/cms/blocks";
import type { HeroData } from "@giotti/cms/blocks/defaults";
import "../blocks.css";

export function Hero({ data }: BlockProps<HeroData>) {
  return (
    <header className="hero">
      <Editable as="h1" field="title" />
      {data.lede && <Editable as="p" className="lede" field="lede" />}
      {data.image && <Editable type="image" field="image" sizes="100vw" eager />}
    </header>
  );
}
```

Pour un bloc propre au site, il faut écrire son schéma avec `fields`. Un exemple complet se trouve dans `src/cms/blocks/Steps.tsx` du site Kalon Nodoz.

| Champ | Contenu | Points importants |
| --- | --- | --- |
| `fields.text({ label, max, optional, hint, pattern })` | texte simple | Toujours affiché comme du texte, jamais interprété comme du HTML. Les caractères de contrôle sont retirés. Le panneau affiche une zone multiligne au-delà de 160 caractères. `pattern: { regex, message }` impose un format (téléphone, code postal…). |
| `fields.slug({ label })` | adresse d'URL | Minuscules, chiffres et tirets, ex. `carpe-diem`. Une fois publiée, elle ne change plus dans l'éditeur. |
| `fields.number({ label, min, max, integer, unit, optional })` | nombre | Le panneau accepte la virgule (`12,50`). `unit` s'affiche après le champ. |
| `fields.boolean({ label })` | case à cocher | `false` par défaut. |
| `fields.group(shape, { label })` | sous-objet | Des champs regroupés sous un titre, ex. les mentions légales. |
| `fields.richtext({ label, max, optional })` | gras, italique, lien | **Rien d'autre** n'est accepté. Les liens `javascript:` et `data:` sont refusés. |
| `fields.image({ label, optional })` | `{ src, alt }` | Le texte alternatif est obligatoire. `src` doit être sous `src/assets/`. |
| `fields.link({ label, optional })` | `{ label, href }` | Accepte `/chemin`, `#ancre`, `http(s):`, `mailto:` et `tel:`. |
| `fields.select({ label, options, fallback, labels })` | une valeur parmi une liste | `labels` donne le libellé affiché pour chaque option. |
| `fields.list(item, { label, max, unique, editable })` | tableau | `editable: true` : le client peut ajouter, réordonner et supprimer des éléments, jusqu'à `max` (galerie, vins, événements…). Sinon le nombre d'éléments est fixe. `unique: "slug"` interdit deux éléments avec la même valeur pour ce champ. |

Tous les champs acceptent `hint`, une aide affichée sous le champ dans l'éditeur.

`<Editable field="chemin">` rend la valeur ; dans l'éditeur, elle devient modifiable en place. Le chemin suit la structure des données : `"title"`, `"steps.2.title"`, `"images.0"`. Les types disponibles sont `text` (par défaut), `richtext`, `image` et `link`. Les réglages qui ne se voient pas dans la page (position d'une image, liens…) apparaissent automatiquement dans le panneau de droite, construit à partir du schéma.

### Ce que le client peut modifier

Par défaut (`structure: "locked"`), le client **met à jour le contenu** ; la **structure** reste votre travail.

| Le client peut | Réservé au développeur |
| --- | --- |
| Textes, textes riches (gras, italique, lien), titre et description Google | Ajouter, supprimer, déplacer ou dupliquer des blocs |
| Remplacer une image (texte alternatif obligatoire) | Ajouter ou retirer un champ facultatif |
| Nombres et cases à cocher (prix, disponibilité…) | Réglages de mise en page (`select`), adresses des liens (`link`) |
| Ajouter, retirer, réordonner les éléments des listes `editable`, et tout modifier à l'intérieur | Nombre d'éléments des autres listes, adresses déjà publiées (`slug`) |

L'éditeur masque ce qui est réservé, et **le serveur refuse** toute publication qui change la structure (erreur 422), même envoyée à la main. Pour savoir ce qui a changé, il compare le brouillon à la version publiée.

Une liste est donc « ouverte » quand ses éléments sont du contenu que le client gère lui-même : photos d'une galerie, vins, événements, questions de la FAQ.

Limite connue : à l'intérieur d'une liste ouverte, l'adresse d'un élément déjà publié est figée par l'éditeur seulement. Le serveur ne peut pas distinguer « renommer » de « supprimer puis recréer », ce que la liste ouverte autorise.

Règles à respecter :
- Utilisez `z.strictObject` : toute clé inconnue est refusée à la publication.
- Fixez toujours un `max` raisonnable.
- `defaults()` doit renvoyer un contenu valide.
- Changer le schéma d'un bloc déjà publié peut invalider les pages existantes. Le build échouera alors en indiquant le fichier et le champ fautifs.

### Les informations du site

Certaines informations apparaissent sur plusieurs pages : coordonnées, horaires, prix, FAQ. Chacune est un fichier de données. Le client les modifie **sur les pages, là où elles s'affichent** (cliquer un horaire dans le pied de page le modifie partout), et retrouve tous leurs réglages dans le panneau (« Informations du site », ou en cliquant un élément comme une cuvée).

Chaque entrée est un fichier JSON sous `src/content/`, décrit par un schéma construit avec les mêmes `fields` que les blocs (sauf `richtext`) :

```ts
// src/cms/data.ts
import { z } from "astro/zod";
import { defineData, fields, type DataRegistry } from "@giotti/cms/data";

export const horaires = defineData({
  label: "Horaires",
  description: "Pied de page et page Contact.",   // affiché dans /admin
  file: "src/content/data/horaires.json",
  schema: z.strictObject({
    phone: fields.text({ label: "Téléphone", max: 25 }),
    hours: fields.list(z.strictObject({ days: fields.text({ label: "Jours", max: 60 }), hours: fields.text({ label: "Horaires", max: 80 }) }), { label: "Horaires", max: 7 }),
  }),
});

const data: DataRegistry = { horaires };
export default data;
```

Ajoutez `data: "./src/cms/data.ts"` aux options de `giottiCms`, créez le fichier JSON correspondant, puis lisez-le dans le code du site :

```ts
// src/data/site.ts
import { parseData } from "@giotti/cms/data";
import { assetImage } from "@giotti/cms/images";
import { horaires } from "../cms/data";
import horairesJson from "../content/data/horaires.json";

export const contact = parseData(horaires, horairesJson);   // typé, validé au build
// Pour un champ image : assetImage(valeur.src) donne l'image à passer à <Picture>.
```

- `parseData` fait **échouer le build** si le fichier ne respecte pas le schéma, en indiquant le champ fautif.
- `defineData` refuse tout fichier hors de `src/content/**/*.json` dès le chargement.
- Pour migrer un fichier de données TypeScript existant, gardez ses exports et faites-le lire les JSON : les pages n'ont pas à changer. C'est ce qu'a fait Kalon Nodoz avec `src/data/domaine.ts`.
- Ce qui ne doit pas être modifié par le client (coordonnées GPS, mentions obligatoires, données importées automatiquement) reste dans le code.

### Toutes les pages modifiables

L'éditeur (`/admin/edit`) affiche n'importe quelle page du site, avec son en-tête et son pied de page, et met tout à jour **à chaque frappe** : un prix changé dans le panneau change la carte de l'accueil, la liste et la fiche. On change de page avec le menu en haut, ou en cliquant les liens du site comme sur le site. Un seul brouillon pour tout le site, une seule publication (un commit).

Pour cela, tout ce qui s'affiche est un composant React rendu en HTML statique (zéro JavaScript sur le site public) :

- **Les sections d'une page** sont des blocs (§ « Les blocs »). Un bloc lit les fichiers de données avec `useData("vins")` et la page courante avec `useRoute()`.
- **Un élément d'un fichier de données** devient modifiable en place avec `<DataScope data="vins" path="cuvees.2">` : les `<Editable field="name" />` à l'intérieur visent cette cuvée. `useSelectable()` sur l'élément racine (la carte du vin) permet de le sélectionner d'un clic pour afficher tous ses réglages.
- **L'en-tête et le pied de page** sont rendus sur les pages publiques par `<Region component={SiteHeader} />` (dans le layout Astro), et dans l'éditeur par le composant `frame`.
- **Une page par élément** (une fiche par vin) : `pages.vin = { url: "/vins/[slug]", entries: { data: "vins", list: "cuvees", key: "slug", label: "name" } }`. Un seul fichier de blocs pour toutes les fiches ; chaque bloc retrouve sa cuvée avec `useRoute().params.slug`.

Pour convertir une page `.astro` existante sans changer son rendu : reprenez son HTML à l'identique en JSX, et ses styles scopés depuis le CSS compilé en remplaçant `[data-astro-cid-…]` par un attribut à vous (`[data-kn-home]`), posé sur les mêmes éléments. Kalon Nodoz l'a fait pour l'accueil, la liste des vins et les fiches (`src/cms/sections/`, `src/cms/styles/`).

### PDF au build

Une page du site peut devenir un PDF téléchargeable, toujours à jour : une plaquette aux prix du site, par exemple. À chaque build (donc à chaque publication), Chrome imprime la page et écrit le PDF **à côté d'elle** dans la sortie publiée.

1. Dans `astro.config.mjs` : `giottiCms({ …, pdf: ["/plaquette"] })`, ou `pdf: true` pour imprimer toutes les pages marquées (pratique quand elles sont générées depuis des données). La page doit être prérendue.
2. Dans la page : `<meta name="giotti:pdf" content="Ma-Plaquette.pdf" />` donne le nom du fichier, ici `/plaquette/Ma-Plaquette.pdf`. Le format vient du CSS de la page (`@page { size: A4 landscape; margin: 0 }`) ; les fonds sont imprimés.
3. Facultatif : une fois les polices chargées, la page peut poser `document.documentElement.dataset.pdfError = "…"` (un texte trop long qui déborde…). Le build échoue alors avec ce message, au lieu de publier un PDF abîmé.

Chrome utilisé : sur Vercel, `@sparticuz/chromium` (aucun réglage). En local, le Chrome installé, ou celui de `CHROME_PATH` ; sans Chrome, le PDF est sauté avec un avertissement. Sur Vercel, toute erreur fait échouer le build : le site en ligne garde alors la version précédente. `puppeteer-core` doit cibler la même version majeure de Chrome que `@sparticuz/chromium` : à mettre à jour ensemble.

### Outils du site

Quand un formulaire ne suffit pas (Kalon Nodoz : l'outil de plaquette, avec son aperçu), le site écrit sa propre page d'administration, et le CMS s'occupe de la sécurité et de la publication.

1. Les données de l'outil sont des **informations du site** comme les autres (`defineData`), avec `hidden: true` : elles n'apparaissent pas dans les formulaires de l'éditeur, mais sont validées et publiées par le CMS.
2. La page, sous `/admin/` (donc protégée par le middleware du CMS), non prérendue :
   ```astro
   ---
   import { loadTool } from "@giotti/cms/tools/server";
   export const prerender = false;
   const tool = await loadTool(Astro, ["vins", "plaquettes"]); // sans session : redirection vers la connexion
   if (tool instanceof Response) return tool;
   ---
   <MonOutil client:only="react" data={tool} />
   ```
   `tool.docs.vins` contient `{ content, sha }` : le contenu publié et sa version.
3. Dans le navigateur, `publishTool(tool.csrf, [{ id: "vins", sha, content }])` (de `@giotti/cms/tools/client`) publie les fichiers modifiés en un commit, avec les mêmes contrôles que l'éditeur (schéma, structure verrouillée, conflit si le fichier a changé entre-temps : 409).
4. `giottiCms({ tools: [{ label: "Plaquettes", href: "/admin/plaquettes" }] })` ajoute l'outil sur `/admin`.

---

## 3. Variables d'environnement

| Variable | Exemple | Rôle |
| --- | --- | --- |
| `ADMIN_USER` | `marie` | Identifiant de connexion : 1 à 64 caractères parmi lettres, chiffres, `. _ @ -`. |
| `ADMIN_PASSWORD_HASH` | `scrypt:32768:8:1:…` | Hash du mot de passe ([§ 3.1](#31-générer-le-hash-du-mot-de-passe)). **Jamais le mot de passe en clair.** |
| `SESSION_SECRET` | 64 caractères aléatoires | Chiffre et signe les cookies de session. Au moins 32 caractères variés. |
| `GITHUB_TOKEN` | `github_pat_…` | Token fine-grained ([§ 3.2](#32-créer-le-token-github)). |
| `GITHUB_REPO` | `giotti-studio/site-client` | Dépôt dans lequel les publications sont commitées. |
| `CMS_BRANCH` | `main` | Branche sur laquelle chaque publication est commitée. C'est normalement la branche de production de Vercel. |

**En production, le CMS refuse de démarrer s'il manque une variable ou si une valeur est faible.** Ces six variables sont obligatoires, et le contrôle se fait à deux niveaux :
- **Au build** : le déploiement de production Vercel (`VERCEL_ENV=production`) échoue, avec la liste des variables en cause. Les valeurs elles-mêmes ne sont jamais affichées.
- **À l'exécution** : toutes les routes du CMS répondent `503 CMS indisponible`, et le site public n'est pas touché.

Sont considérés comme faibles un mot de passe de la liste `admin`, `password`, `123456`, `azerty`…, ainsi qu'un secret trop court ou trop répétitif.

Générer le secret de session :

```bash
openssl rand -base64 48
```

### 3.1 Générer le hash du mot de passe

```bash
npm run cms:hash
# Mot de passe admin : ************   (rien ne s'affiche)
# Confirmez : ************
# ADMIN_PASSWORD_HASH=scrypt:32768:8:1:…
```

- Le mot de passe doit faire au moins 12 caractères. Un gestionnaire de mots de passe peut en générer un de 20 caractères ou plus.
- Le hash est en scrypt (`node:crypto`, N=2¹⁵, r=8, p=1, sel aléatoire de 16 octets).
- Copiez la ligne affichée dans Vercel. Ne la mettez jamais dans un fichier commité. Le mot de passe en clair, lui, n'est stocké nulle part.
- Pour changer de mot de passe, régénérez le hash, remplacez la variable et redéployez.

### 3.2 Créer le token GitHub

Allez dans GitHub → *Settings* → *Developer settings* → *Personal access tokens* → **Fine-grained tokens** → *Generate new token*, puis remplissez :

1. **Resource owner** : le compte ou l'organisation propriétaire du dépôt du site.
2. **Expiration** : 1 an au plus. Notez la date dans un agenda : à l'expiration, la publication renverra une erreur.
3. **Repository access** : *Only select repositories*, avec **seulement le dépôt du site**.
4. **Permissions → Repository permissions** :
   - **Contents : Read and write**, la seule permission à activer ;
   - *Metadata : Read-only* est ajoutée d'office par GitHub ;
   - tout le reste reste sur *No access*.
5. Copiez le token (`github_pat_…`) directement dans la variable `GITHUB_TOKEN` sur Vercel.

À savoir :
- Les commits apparaissent au nom du propriétaire du token, avec un message du type `cms: publication de la page « Accueil » (par marie)`.
- **Branche protégée** : si `CMS_BRANCH` exige des pull requests ou des vérifications, la publication échouera. Il faut alors autoriser ce token à contourner la règle, ou publier sur une branche dédiée.
- **Organisation GitHub** : elle peut exiger l'approbation des tokens fine-grained par un administrateur.
- **Token compromis** : révoquez-le immédiatement sur GitHub, puis créez-en un nouveau. Le token ne quitte jamais le serveur : il n'est envoyé ni au navigateur, ni dans les journaux.

### 3.3 Configurer Vercel

Allez dans *Project → Settings → Environment Variables* :

- Ajoutez les six variables pour l'environnement **Production uniquement**.
  - Les déploiements *Preview* n'ont alors pas d'admin (503), ce qui est voulu : une preview ne doit pas pouvoir commiter sur la branche de production.
  - Leur build ne fait qu'avertir que les variables manquent.
- Cochez **Sensitive** pour `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` et `GITHUB_TOKEN`.
- Redéployez après chaque modification de variable.

Ensuite, configurez la limitation de requêtes du pare-feu : voir [docs/securite.md](docs/securite.md#2-limitation-de-requêtes).

> Le plan Hobby de Vercel est réservé à un usage non commercial. Pour un site client en production, passez au plan Pro.

---

## 4. Fonctionnement et limites

- **Brouillon** : il reste dans le navigateur (localStorage, et IndexedDB pour les images) jusqu'à « Publier ». Il survit à un rechargement, mais pas à un changement d'appareil.
- **Publication**
  - La page et ses nouvelles images partent dans **un seul commit atomique**.
  - Si quelqu'un a publié la même page entre-temps, la publication est refusée (409) au lieu d'écraser son travail.
  - Le site est à jour après le redéploiement Vercel, soit une à deux minutes.
- **Images**
  - Elles sont recompressées dans le navigateur : 2400 px au plus, JPEG conservé, PNG/WebP convertis en WebP.
  - Les métadonnées sont retirées, dont la position GPS.
  - Le serveur vérifie le vrai format, les dimensions (40 mégapixels au plus), le poids et le nom, qui est recalculé à partir du contenu.
  - Une image publiée mais pas encore déployée est servie dans l'éditeur par `/api/cms/image`, une route réservée à l'admin.
- **Limites par publication**
  - Requête de 4 Mo au total (Vercel plafonne à 4,5 Mo), 10 nouvelles images au plus, page JSON de 512 Ko au plus.
  - Une page contient 60 blocs au plus.
  - Au-delà de ces limites, il faut publier en plusieurs fois.
- **Session** : elle dure 8 heures. Si elle expire, le brouillon est conservé : on se reconnecte puis on publie.
- **Images orphelines** : une image remplacée reste dans le dépôt. On peut les supprimer de temps en temps à la main, après avoir vérifié avec `grep` qu'elles ne sont plus référencées dans `src/content/`.

## 5. Développer le CMS

```bash
npm test        # tests unitaires (sécurité des chemins, auth, validation, envois d'images, éditeur)
npm run check   # TypeScript strict
npm run build   # vérifie aussi que le site public est inchangé
```

Organisation du code :

| Dossier | Contenu |
| --- | --- |
| `src/index.ts` | L'intégration Astro : routes injectées, middleware, modules virtuels. |
| `src/auth/` | L'authentification : `requireAdmin`, `AuthProvider`, identifiants + scrypt + iron-session. |
| `src/server/` | Côté serveur : liste blanche des chemins, validation, envois d'images, stockage GitHub ou local, en-têtes de sécurité, limitation de requêtes. |
| `src/blocks/` | L'API des auteurs de blocs (`defineBlock`, `fields`, `Editable`) et le rendu public. |
| `src/editor/` | L'éditeur React, avec la coque et le canevas en iframe. |
| `src/routes/` | Les pages et routes d'API injectées. |
