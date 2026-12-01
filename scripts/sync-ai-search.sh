#!/usr/bin/env bash
# Carica le pagine generate in dist/ nell'archivio R2 usato dal bot "Chiedi a RossoZingone"
# (istanza AI Search: rossozingone-search). Da lanciare dopo `npm run build`, oppure con `npm run sync:ai`.
# AI Search rielabora i file cambiati alla sincronizzazione notturna (o premendo Sync nella dashboard).
set -u
BUCKET="rossozingone-ai-search"
export CLOUDFLARE_ACCOUNT_ID="acf561660ad578a2e7cae93d18bd2895"

cd "$(dirname "$0")/.." || exit 1
if [ ! -f dist/index.html ]; then
  echo "dist/ non trovata: esegui prima npm run build"; exit 1
fi

ok=0; ko=0
while read -r f; do
  if npx wrangler r2 object put "$BUCKET/$f" --file="dist/$f" --content-type="text/html" --remote </dev/null >/dev/null 2>&1; then
    ok=$((ok+1)); echo "OK      $f"
  else
    ko=$((ko+1)); echo "ERRORE  $f"
  fi
done < <(find dist -name 'index.html' | sed 's#^dist/##' | sort)

echo "Caricate: $ok   Errori: $ko"
[ "$ko" -eq 0 ] || echo "Se gli errori dicono login/token: esegui npx wrangler login e riprova."
