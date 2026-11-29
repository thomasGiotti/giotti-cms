#!/usr/bin/env bash
# Migrate giotti-cms to standalone GitHub repo + submodule in each site.
# Run AFTER creating https://github.com/thomasGiotti/giotti-cms on GitHub.
set -e

ROOT="$HOME/WebstormProjects"
REMOTE="https://github.com/thomasGiotti/giotti-cms.git"

echo "=== 1/5  Push giotti-cms to GitHub ==="
cd "$ROOT/giotti-cms"
git remote set-url origin "$REMOTE" 2>/dev/null || git remote add origin "$REMOTE"
git push -u origin main

echo "=== 2/5  Migrate kalon-nodoz ==="
cd "$ROOT/kalon-nodoz"
git rm -r packages/giotti-cms
git commit -m "chore: remove inline giotti-cms (replaced by submodule)"
git submodule add "$REMOTE" packages/giotti-cms
git commit -m "chore: add giotti-cms as git submodule"

echo "=== 3/5  Migrate drbettinger ==="
cd "$ROOT/drbettinger"
git rm -r packages/giotti-cms
git commit -m "chore: remove inline giotti-cms (replaced by submodule)"
git submodule add "$REMOTE" packages/giotti-cms
git commit -m "chore: add giotti-cms as git submodule"

echo "=== 4/5  Reinstall dependencies ==="
cd "$ROOT/kalon-nodoz" && npm install
cd "$ROOT/drbettinger" && npm install

echo "=== 5/5  Verify builds ==="
cd "$ROOT/kalon-nodoz" && npx astro check --minimumFailingSeverity error
cd "$ROOT/drbettinger" && npx astro check --minimumFailingSeverity error

echo ""
echo "Done. Push each site to GitHub to trigger Vercel redeploy:"
echo "  cd $ROOT/kalon-nodoz && git push"
echo "  cd $ROOT/drbettinger && git push"
echo ""
echo "Note: since giotti-cms is a PUBLIC repo, Vercel clones submodules automatically."
