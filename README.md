# @giotti/cms

Mini-CMS de Giotti Studio pour les sites Astro.

- **Édition visuelle** : le client modifie la vraie page, en place (textes, textes riches, images, blocs).
- **Pas de base de données** : le contenu est un fichier JSON par page dans `src/content/`, les images dans `src/assets/cms/`.
- **Publication = un commit GitHub** : Vercel redéploie, le site public reste 100 % statique.

Seules `/admin`, `/auth/*` et `/api/cms/*` tournent en fonctions serveur.

Pour aller plus loin :
- [docs/securite.md](docs/securite.md) : checklist de mise en production et limitation de requêtes.
- [docs/auth-oauth.md](docs/auth-oauth.md) : remplacer identifiant/mot de passe par OAuth.

---

## Prérequis

| Condition | Détail |
| --- | --- |
| **Astro ≥ 7** | Site Astro existant ou nouveau (`npm create astro@latest`) |
| **Node ≥ 22.18** | Vérifié au démarrage |
| **Adapter serveur** | `@astrojs/vercel` en général — requis pour les routes d'admin |
| **Repo GitHub pour le site** | Vercel déploie depuis GitHub ; la publication CMS y commite |
| **`giotti-cms` comme submodule** | Voir § 1.1 — Vercel clone les submodules publics automatiquement |

---

## Intégrer le CMS sur un nouveau site

### Étape 1 — Ajouter le submodule

```bash
git submodule add https://github.com/thomasGiotti/giotti-cms.git packages/giotti-cms
```

Dans `package.json` du site :

```jsonc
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

### Étape 2 — `astro.config.mjs`

```js
import { defineConfig } from "astro/config";
import vercel from "@astrojs/vercel";
import giottiCms from "@giotti/cms";

export default defineConfig({
  site: "https://exemple.fr",
  adapter: vercel(),
  integrations: [
    giottiCms({
      pages: {
        accueil: { label: "Accueil", file: "src/content/pages/accueil.json", url: "/" },
        // autres pages…
      },
      // options avancées — voir § 2 :
      // blocks, layout, frame, editorStyles, data, locales, pdf…
    }),
  ],
});
```

### Étape 3 — Collection de contenu (`src/content.config.ts`)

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

### Étape 4 — Premier fichier de contenu (`src/content/pages/accueil.json`)

```json
{
  "meta": { "title": "Accueil", "description": "Description SEO." },
  "blocks": [
    { "id": "hero000001", "type": "hero", "data": { "title": "Bienvenue" } }
  ]
}
```

### Étape 5 — Page publique (`src/pages/index.astro`)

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

### Étape 6 — Tester en local

```bash
npm run dev    # http://localhost:4321/admin → identifiants : admin / admin
```

En local, sans variables d'environnement :
- `admin` / `admin` sont acceptés **uniquement sur localhost** (bloqués via ngrok ou tunnel) ;
- « Publier » écrit directement dans les fichiers du projet, sans GitHub ;
- les sessions sont perdues au redémarrage du serveur.

### Étape 7 — Mettre en ligne

Une fois le code poussé sur `main` :

1. **Hash du mot de passe** :
   ```bash
   npm run cms:hash    # → ADMIN_PASSWORD_HASH=scrypt:…
   ```
2. **Secret de session** :
   ```bash
   openssl rand -base64 48    # → SESSION_SECRET
   ```
3. **Token GitHub** : fine-grained, limité au repo du site, permission *Contents : Read and write* uniquement ([§ 2.2](#22-créer-le-token-github)).
4. **Projet Vercel** : *Add New → Project*, importez le repo. Astro est détecté automatiquement.
5. **Variables d'environnement** dans *Settings → Environment Variables*, **Production uniquement** :

   | Variable | Valeur | Sensible |
   | --- | --- | --- |
   | `ADMIN_USER` | identifiant admin, ex. `marie` | |
   | `ADMIN_PASSWORD_HASH` | résultat de l'étape 1 | ✓ |
   | `SESSION_SECRET` | résultat de l'étape 2 | ✓ |
   | `GITHUB_TOKEN` | token de l'étape 3 | ✓ |
   | `GITHUB_REPO` | `proprietaire/repo`, ex. `thomasGiotti/mon-site` | |
   | `CMS_BRANCH` | branche de production, ex. `main` | |

6. **Redéployer** : *Deployments → Redeploy*. Si une variable manque, le build échoue en indiquant laquelle.
7. **Pare-feu** : ajouter la règle de limitation de requêtes ([docs/securite.md](docs/securite.md#2-limitation-de-requêtes)).
8. **Vérifier** : ouvrir `https://<site>/admin`, modifier un texte, publier → un commit doit apparaître sur GitHub et le site se mettre à jour en 1-2 minutes.

---

## Mettre à jour le CMS dans un site existant

```bash
git submodule update --remote packages/giotti-cms
git add packages/giotti-cms && git commit -m "chore: update giotti-cms" && git push
```

Vercel redéploie automatiquement.

---

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| Build Vercel échoue : « Configuration CMS invalide » | Variable manquante ou trop faible — le message indique laquelle |
| `/admin` répond 503 « CMS indisponible » | Variables absentes pour cet environnement (Preview), ou redéploiement manquant après ajout |
| « Identifiant ou mot de passe incorrect » | Hash ne correspond pas — régénérer avec `npm run cms:hash`, recoller en entier |
| Éditeur ne s'ouvre pas / publication échoue | Token expiré, mauvaise permission, `GITHUB_REPO` ou `CMS_BRANCH` incorrect, branche protégée — voir logs Vercel (filtre `giotti-cms`) |
| « Le contenu a été modifié entre-temps » | Publication concurrente — recharger la page, le brouillon est proposé à la restauration |
| Publication OK mais site inchangé | Déploiement Vercel en cours ou échoué — vérifier *Deployments* |
| Build échoue après `git submodule update` | Changement de schéma incompatible avec le contenu existant — vérifier les fichiers JSON signalés |

---

## 1. Adapter au design du site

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

## 2. Variables d'environnement

| Variable | Exemple | Rôle |
| --- | --- | --- |
| `ADMIN_USER` | `marie` | Identifiant de connexion : 1 à 64 caractères parmi lettres, chiffres, `. _ @ -`. |
| `ADMIN_PASSWORD_HASH` | `scrypt:32768:8:1:…` | Hash du mot de passe ([§ 2.1](#21-générer-le-hash-du-mot-de-passe)). **Jamais le mot de passe en clair.** |
| `SESSION_SECRET` | 64 caractères aléatoires | Chiffre et signe les cookies de session. Au moins 32 caractères variés. |
| `GITHUB_TOKEN` | `github_pat_…` | Token fine-grained ([§ 2.2](#22-créer-le-token-github)). |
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

### 2.1 Générer le hash du mot de passe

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

### 2.2 Créer le token GitHub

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

### 2.3 Configurer Vercel

Allez dans *Project → Settings → Environment Variables* :

- Ajoutez les six variables pour l'environnement **Production uniquement**.
  - Les déploiements *Preview* n'ont alors pas d'admin (503), ce qui est voulu : une preview ne doit pas pouvoir commiter sur la branche de production.
  - Leur build ne fait qu'avertir que les variables manquent.
- Cochez **Sensitive** pour `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` et `GITHUB_TOKEN`.
- Redéployez après chaque modification de variable.

Ensuite, configurez la limitation de requêtes du pare-feu : voir [docs/securite.md](docs/securite.md#2-limitation-de-requêtes).

> Le plan Hobby de Vercel est réservé à un usage non commercial. Pour un site client en production, passez au plan Pro.

---

## 3. Fonctionnement et limites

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

## 4. Développer le CMS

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
