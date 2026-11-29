# Sécurité

## 1. Checklist de mise en production

À dérouler pour chaque nouveau site, puis à revoir une fois par an (au renouvellement du token GitHub).

### Secrets

- [ ] Les six variables sont définies sur Vercel, pour l'environnement **Production** seulement (README, § 3) :
  - `ADMIN_USER`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` ;
  - `GITHUB_TOKEN`, `GITHUB_REPO`, `CMS_BRANCH`.
- [ ] `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` et `GITHUB_TOKEN` sont cochées **Sensitive**.
- [ ] Le mot de passe fait au moins 12 caractères (idéalement 20 ou plus, généré). Il est propre à ce site et le client le garde dans un gestionnaire de mots de passe.
- [ ] `SESSION_SECRET` a été généré par `openssl rand -base64 48` et n'est réutilisé sur aucun autre site.
- [ ] Le token GitHub est **fine-grained** :
  - un seul dépôt ;
  - *Contents : Read and write* et rien d'autre ;
  - une date d'expiration, notée dans un agenda.
- [ ] Aucun secret n'est commité. Pour le vérifier : `git log -p | grep -E "github_pat_|scrypt:"` ne doit rien renvoyer, et `.env` doit figurer dans `.gitignore`.
- [ ] Aucun secret ne se trouve dans le site généré : `grep -rE "github_pat_|scrypt:" .vercel/output/static dist 2>/dev/null` ne doit rien renvoyer.

### Plateforme

- [ ] La règle de limitation de requêtes est active dans le pare-feu ([§ 2](#2-limitation-de-requêtes)).
- [ ] Le domaine est servi en HTTPS uniquement. C'est le cas par défaut sur Vercel, et le cookie de session `__Host-` l'impose.
- [ ] La branche `CMS_BRANCH` accepte les commits du token. Une règle de protection qui exige des pull requests fera échouer les publications.
- [ ] Les déploiements Preview n'ont pas les variables, ou alors une branche et un token de test distincts.

### Vérifications sur le site déployé

```bash
SITE=https://exemple.fr

# 1. En-têtes de sécurité de l'admin (CSP stricte, DENY, no-store, noindex)
curl -sI $SITE/auth/login | grep -iE "content-security|x-frame|cache-control|x-robots|x-content-type"

# 2. L'admin est fermée sans session
curl -s -o /dev/null -w "%{http_code}\n" $SITE/admin                        # 302 vers /auth/login
curl -s -o /dev/null -w "%{http_code}\n" -X POST $SITE/api/cms/publish \
  -H "origin: $SITE"                                                        # 401

# 3. Une écriture venant d'un autre site est refusée
curl -s -o /dev/null -w "%{http_code}\n" -X POST $SITE/api/cms/publish \
  -H "origin: https://pirate.example"                                       # 403

# 4. Mauvaise méthode
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE $SITE/api/cms/publish       # 405

# 5. Le site public n'a pas changé : aucune trace du CMS
curl -s $SITE/ | grep -c "giotti"                                           # 0
```

Puis, dans un navigateur :
- [ ] `admin` / `admin` est refusé avec le message générique « Identifiant ou mot de passe incorrect », qui apparaît après environ une seconde.
- [ ] Les vrais identifiants donnent accès à l'admin. Une publication test crée bien un commit sur GitHub, puis le site se met à jour.
- [ ] La console du navigateur n'affiche aucune violation de CSP dans l'éditeur.

## 2. Limitation de requêtes

Le CMS limite déjà les requêtes en mémoire, sans base de données :

| Action | Limite |
| --- | --- |
| Connexion | 10 essais / 15 min par IP, 30 essais / 15 min par identifiant |
| Publication | 20 / min par admin |

**Ces limites ne suffisent pas seules** : sur Vercel, chaque instance de fonction a sa propre mémoire, et un attaquant qui tombe sur plusieurs instances multiplie son quota. La vraie limite doit se faire **en amont, dans le pare-feu**. Le délai fixe d'une seconde sur chaque échec de connexion et le hash scrypt rendent de toute façon le brute-force très lent.

Seules les requêtes `POST` sont visées. Les pages de l'admin et les aperçus d'images (`GET`) restent libres, pour ne pas gêner l'édition.

### Vercel — plan Hobby

Le plan Hobby permet **une seule règle de limitation de requêtes**, parmi 3 règles personnalisées. Elle compte par IP, sur une fenêtre fixe de 10 s à 10 min.

Dans le tableau de bord : *Project → Firewall → Configure → + New Rule* :

- **Nom** : `CMS — connexion et publication`
- **If**, en deux groupes reliés par **OR** :
  - groupe 1 : *Request Method* `equals` `POST` **AND** *Request Path* `starts with` `/auth/`
  - groupe 2 : *Request Method* `equals` `POST` **AND** *Request Path* `starts with` `/api/cms/`
- **Then** : *Rate Limit*
  - Fixed Window : **60 s**
  - **10 requêtes**
  - clé : **IP**
  - action une fois la limite atteinte : *Too Many Requests* (429)
- **Save**, puis **Review Changes → Publish**. Une règle n'est active qu'une fois publiée.

La même règle en ligne de commande (Vercel CLI, dans le dossier lié au projet) :

```bash
vercel firewall rules add "CMS — connexion et publication" \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --condition '{"type":"path","op":"pre","value":"/auth/"}' \
  --or \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --condition '{"type":"path","op":"pre","value":"/api/cms/"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 10 --rate-limit-keys ip
```

Dix requêtes par minute suffisent largement à un humain : une connexion, puis quelques publications. Le plan Hobby inclut 1 million de requêtes autorisées par la limitation.

### Vercel — plan Pro

Le plan Pro permet jusqu'à 40 règles. On sépare alors les cas, avec des limites plus fines :

| Règle | Conditions | Fenêtre | Limite (par IP) | Action |
| --- | --- | --- | --- | --- |
| `CMS — connexion` | `POST`, chemin `= /auth/login` | 60 s | 5 | Deny |
| `CMS — écritures` | `POST`, chemin commence par `/api/cms/` | 60 s | 20 | Too Many Requests |
| `CMS — pages admin` | chemin commence par `/admin` ou `/api/cms/image` | 60 s | 300 | Too Many Requests |

La troisième règle plafonne le coût des fonctions (facturées à l'usage sur Pro) en cas de rafale sur l'admin.

```bash
vercel firewall rules add "CMS — connexion" \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --condition '{"type":"path","op":"eq","value":"/auth/login"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 5 --rate-limit-keys ip --rate-limit-action deny

vercel firewall rules add "CMS — écritures" \
  --condition '{"type":"method","op":"eq","value":"POST"}' \
  --condition '{"type":"path","op":"pre","value":"/api/cms/"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 20 --rate-limit-keys ip

vercel firewall rules add "CMS — pages admin" \
  --condition '{"type":"path","op":"pre","value":"/admin"}' \
  --or \
  --condition '{"type":"path","op":"pre","value":"/api/cms/image"}' \
  --action rate_limit --rate-limit-window 60 --rate-limit-requests 300 --rate-limit-keys ip
```

Pour vérifier qu'une règle fonctionne, envoyez une douzaine de `POST` sur `/auth/login` avec `curl` : à partir de la limite, la réponse doit passer à `429` (ou `403` avec *Deny*). L'onglet *Firewall* du projet montre les requêtes bloquées.

### Cloudflare (si le domaine passe par Cloudflare)

À utiliser seulement si le DNS du site est déjà « proxied » (nuage orange) devant Vercel. Vercel déconseille ce montage : son pare-feu ne voit plus les vraies IP des visiteurs, mais celles de Cloudflare. Si Cloudflare ne sert que de DNS (nuage gris), configurez Vercel comme ci-dessus.

Dans *Security → WAF → Rate limiting rules → Create rule*, avec l'expression :

```
(http.request.uri.path eq "/auth/login") or (http.request.uri.path eq "/api/cms/publish")
```

| Plan | Règles | Réglage conseillé |
| --- | --- | --- |
| **Free** | 1 règle, le chemin est le seul champ disponible, période et blocage fixés à 10 s | **5 requêtes / 10 s** par IP → *Block* pendant 10 s. |
| **Pro** | 2 règles, période jusqu'à 1 min, blocage jusqu'à 1 h | Règle 1 : `/auth/login`, **5 / 1 min** → *Block* 1 h. Règle 2 : chemin commençant par `/api/cms/`, **20 / 1 min** → *Block* 10 min. |

Le comptage se fait par IP sur tous les plans non Enterprise.

Derrière Cloudflare, le limiteur interne du CMS voit des IP de Cloudflare, partagées entre visiteurs : un attaquant peut alors épuiser le quota de connexion de l'admin. C'est une raison de plus pour laisser Cloudflare faire la limitation.

## 3. Ce qui est protégé, et comment

| Risque | Protection |
| --- | --- |
| Deviner le mot de passe | Hash scrypt (N=2¹⁵), comparaison en temps constant. Scrypt est calculé même si l'identifiant est inconnu. Message identique dans tous les cas et délai fixe d'une seconde. Limites en mémoire et dans le pare-feu. |
| Identifiants par défaut | `admin` / `admin` n'existe qu'en dev, sans variables, et uniquement sur `localhost`. En production, une variable manquante ou faible bloque le build et le CMS répond 503. |
| Vol ou falsification de session | Cookie `__Host-` en `HttpOnly`, `Secure` et `SameSite=Strict`, chiffré et signé (iron-session). Expiration de 8 h, vérifiée côté serveur. |
| CSRF | Toute écriture exige la même origine (`Sec-Fetch-Site` ou `Origin`) **et** un jeton de session (`x-csrf-token`). Le formulaire de connexion et la déconnexion ont leur propre jeton. Méthodes strictes, 405 sinon. |
| Écriture d'un fichier arbitraire | Le client n'envoie jamais de chemin : il envoie un **identifiant de page ou de données**, que la configuration du site traduit en fichier. Liste blanche : `src/content/**/*.json` et `<imagesDir>/*.jpg/png/webp`. `..`, chemins absolus, `\`, `:` et octets nuls sont refusés, puis le chemin est revérifié avant chaque écriture. |
| Contenu malveillant | Validation Zod stricte côté serveur à chaque publication : clés inconnues refusées, longueurs maximales, liens `javascript:` et `data:` refusés. Le texte riche n'accepte que gras, italique et lien. Rien n'est inséré comme HTML brut. |
| Image piégée | Le vrai format est lu dans le fichier (signature), et ses dimensions sont relues. Le nom est recalculé à partir du contenu. Poids et nombre sont limités. SVG, HTML et formats déguisés sont refusés. |
| XSS dans l'admin | CSP stricte avec nonce : aucun script externe ni `eval`. `frame-ancestors` est limité à la même origine, `X-Frame-Options`, `nosniff`, `no-referrer`. |
| Fuite d'informations | Les erreurs renvoyées au client sont génériques ; le détail ne va que dans les journaux serveur. Pages admin en `no-store` et `noindex`. Aucun secret n'est envoyé au navigateur. |
| Token GitHub trop puissant | Fine-grained, un seul dépôt, *Contents* uniquement. Utilisé côté serveur seulement. Commits sans `force`. |
| Le client modifie la structure du site | Avec `structure: "locked"` (par défaut), chaque publication est comparée à la version publiée. Blocs, champs facultatifs, réglages, adresses de liens et listes non `editable` doivent être identiques, sinon refus (422). |
| Écraser le travail de quelqu'un | Chaque publication porte le `sha` de la version modifiée. Si le fichier a changé entre-temps, elle est refusée (409). |

## 4. En cas d'incident

| Situation | Que faire |
| --- | --- |
| Mot de passe divulgué | `npm run cms:hash` → nouveau `ADMIN_PASSWORD_HASH` → redéployer. Changez aussi `SESSION_SECRET` pour fermer les sessions ouvertes. |
| Session à révoquer | Changer `SESSION_SECRET` et redéployer : toutes les sessions sont invalidées. |
| Token GitHub divulgué | Le révoquer sur GitHub *immédiatement*, en créer un nouveau, mettre à jour `GITHUB_TOKEN` et redéployer. Vérifier ensuite les commits récents de la branche. |
| Publication malveillante ou erronée | Chaque publication est un commit : `git revert <sha>` puis push, et Vercel redéploie la version précédente. On peut aussi promouvoir un ancien déploiement depuis Vercel (*Instant Rollback*). |
| Attaque en cours sur `/auth/login` | Baisser la limite de la règle du pare-feu, ou activer *Attack Challenge Mode* dans le pare-feu Vercel. |
