#!/usr/bin/env bash
# Controllo Search for Agents sui domini (non modifica nulla, fa solo richieste in lettura).
#   bash scripts/search-for-agents-check.sh pre     -> il sito risponde? rimanda altrove? quante pagine in sitemap?
#   bash scripts/search-for-agents-check.sh verify  -> /.well-known/search risponde con risultati?
#   Aggiungendo dei domini dopo la modalità, controlla solo quelli (es. ... pre fractionalchro.it)
MODE="${1:-pre}"
DOMAINS="
fractionalcaio.it fractionalcao.it fractionalcbo.it fractionalcco.it fractionalcdao.it
fractionalcdo.it fractionalceto.it fractionalcgo.it fractionalcino.it
fractionalcio.it fractionalclo.it fractionalcmaio.it fractionalcno.it fractionalcpo.it
fractionalcro.it fractionalcso.it fractionalcvo.it fractionalcxo.it
fractionalexecutive.me fractionalsaleslead.it
aimarketingmanager.it duediligencemarketing.it gestionerecensioni.it 
mandamarketing.it vibemarketing.it realizeagents.it realizeagents.com 
virtualfractionalmanager.com 
"
[ $# -gt 1 ] && DOMAINS="${*:2}"   # domini passati a mano dopo la modalità sostituiscono l'elenco
UA="Mozilla/5.0 (search-for-agents-check)"

count_pages() { # conta gli URL di pagina nella sitemap (segue sitemap-index)
  local d="$1" xml urls n=0
  for sm in sitemap-index.xml sitemap_index.xml sitemap.xml; do
    xml=$(curl -sL -m 15 -A "$UA" "https://$d/$sm") || continue
    echo "$xml" | grep -q "<loc>" || continue
    if echo "$xml" | grep -q "<sitemapindex"; then
      for child in $(echo "$xml" | grep -o '<loc>[^<]*</loc>' | sed 's#</\?loc>##g'); do
        n=$((n + $(curl -sL -m 15 -A "$UA" "$child" | grep -o '<loc>' | wc -l)))
      done
    else
      n=$(echo "$xml" | grep -o '<loc>' | wc -l)
    fi
    echo "$n ($sm)"; return
  done
  echo "nessuna sitemap"
}

if [ "$MODE" = "pre" ]; then
  printf "%-30s %-6s %-40s %s\n" DOMINIO HTTP "FINISCE SU" "PAGINE IN SITEMAP"
  for d in $DOMAINS; do
    r=$(curl -sL -m 20 -A "$UA" -o /dev/null -w '%{http_code} %{url_effective}' "https://$d/") || r="ERR -"
    code=${r%% *}; final=${r#* }; host=$(echo "$final" | sed -E 's#https?://([^/]+).*#\1#')
    [ "$host" = "$d" ] || [ "$host" = "www.$d" ] && dest="(stesso dominio)" || dest="-> $host"
    printf "%-30s %-6s %-40s %s\n" "$d" "$code" "$dest" "$(count_pages "$d")"
  done
elif [ "$MODE" = "verify" ]; then
  ok=0; ko=0
  printf "%-30s %-6s %s\n" DOMINIO HTTP ESITO
  for d in $DOMAINS; do
    body=$(curl -s -m 30 -A "$UA" -w '\n__HTTP:%{http_code}' --get "https://$d/.well-known/search" --data-urlencode "q=fractional manager")
    code=$(echo "$body" | sed -n 's/^__HTTP://p'); res=$(echo "$body" | grep -c '^## https')
    if [ "$code" = "200" ] && [ "$res" -gt 0 ]; then esito="OK ($res risultati)"; ok=$((ok+1))
    elif [ "$code" = "200" ]; then esito="RISPONDE MA 0 RISULTATI (indicizzazione in corso?)"; ko=$((ko+1))
    elif [ "$code" = "503" ]; then esito="ATTIVO MA NON ANCORA PRONTO (riprova tra qualche minuto)"; ko=$((ko+1))
    else esito="NON ATTIVO"; ko=$((ko+1)); fi
    printf "%-30s %-6s %s\n" "$d" "$code" "$esito"
  done
  echo "OK: $ok   Da controllare: $ko"
else
  echo "Uso: bash scripts/search-for-agents-check.sh [pre|verify]"
fi
