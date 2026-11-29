# Migration des sites existants vers le submodule

## Étape 1 — Créer le repo GitHub et pousser

Sur github.com/new : créer `giotti-cms` (public, sans initialiser).

```bash
cd ~/WebstormProjects/giotti-cms
git remote add origin https://github.com/thomasGiotti/giotti-cms.git
git push -u origin main
```

## Étape 2 — Migrer kalon-nodoz

```bash
cd ~/WebstormProjects/kalon-nodoz

# Supprimer la copie locale du CMS
git rm -r packages/giotti-cms
git commit -m "chore: remove inline giotti-cms copy"

# Ajouter le submodule
git submodule add https://github.com/thomasGiotti/giotti-cms.git packages/giotti-cms
git commit -m "chore: add giotti-cms as submodule"

npm install
```

## Étape 3 — Migrer drbettinger

```bash
cd ~/WebstormProjects/drbettinger

git rm -r packages/giotti-cms
git commit -m "chore: remove inline giotti-cms copy"

git submodule add https://github.com/thomasGiotti/giotti-cms.git packages/giotti-cms
git commit -m "chore: add giotti-cms as submodule"

npm install
```

## Ajouter le CMS à un nouveau site (workflow final)

```bash
cd ~/WebstormProjects/mon-nouveau-site

# 1. Ajouter le submodule
git submodule add https://github.com/thomasGiotti/giotti-cms.git packages/giotti-cms

# 2. Dans package.json, ajouter :
#   "workspaces": ["packages/*"]
#   "scripts": { "cms:hash": "node packages/giotti-cms/bin/hash-password.mjs" }
#   "dependencies": { "@giotti/cms": "*" }

# 3. Installer
npm install @astrojs/vercel @astrojs/react react react-dom
npm install

# 4. Configurer astro.config.mjs (voir README.md § 1.2)
```

## Mettre à jour le CMS dans tous les sites

```bash
# 1. Faire les changements dans ~/WebstormProjects/giotti-cms, commit + push

# 2. Dans chaque site :
git submodule update --remote packages/giotti-cms
git add packages/giotti-cms
git commit -m "chore: update giotti-cms"
git push
```

## Note Vercel

Pour un repo giotti-cms **public** : fonctionne sans configuration.
Pour un repo **privé** : dans Vercel → Project Settings → Git → activer "Clone Submodules".
