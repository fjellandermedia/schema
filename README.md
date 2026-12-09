# Lektionsfria lärare – Finnvedens gymnasium

En webbsida där man anger ett datum och ett tidsintervall och får se vilka lärare som är
lektionsfria då, med schemadata från Skola24.

## Så fungerar det

- `scripts/fetch.mjs` hämtar schemat från Skola24:s API (samma anrop som Skola24:s egen
  webbvisare gör) och sparar alla lektioner per vecka i `site/data/`.
- Finnvedens gymnasium visar inte lärarnas egna scheman publikt. Skriptet bygger därför ihop
  lärarnas scheman från alla klass-, sal- och kursscheman, där lärarnas signaturer står på
  varje lektion.
- `site/` är en statisk sida (HTML/CSS/JS, inget byggsteg) som läser JSON-filerna.
- En GitHub Action (`.github/workflows/pages.yml`) hämtar innevarande vecka och fyra veckor
  framåt varje natt och vid varje push till `main`, och publicerar sidan på GitHub Pages.
  Den kan också köras för hand under fliken **Actions** (där kan man välja fler veckor).

## Hur lärarna delas in

För den valda tiden hamnar varje lärare i en av grupperna:

| Grupp | Betyder |
| --- | --- |
| **Lediga mellan två lektioner** | Har lektion både före och efter samma dag, så de är troligen på skolan. |
| **Lediga före första eller efter sista lektionen** | Har lektioner den dagen, och tiden ligger inom arbetstiden. |
| Har lektion | Har en lektion som överlappar tiden. |
| Utanför arbetstid | Har lektioner den dagen, men tiden ligger utanför arbetstiden. |
| Inga lektioner denna dag | Går inte att avgöra om de arbetar (ledig dag, deltid, annan tjänst). |

Skola24 vet inget om arbetstid, så den ställs in på sidan under **Inställningar**
(standard 08:00–16:30). Har en lärare lektion tidigare eller senare än så räknas den
lärarens arbetsdag från första lektionens start eller till sista lektionens slut.

APL-pass ligger ofta i schemat hela dagen fast läraren inte undervisar, så de räknas
inte som upptagen tid. Det går att ändra under **Inställningar**.

Skola24 visar bara lärarnas signaturer. Under **Inställningar** kan man skriva in namn
(`Hgi Hanna Gidlund`, en per rad). Namnen sparas bara i den egna webbläsaren.

## Begränsningar

- Bara det som står i klass-, sal- och kursscheman syns. Möten, konferenser och annat som
  bara läggs i lärarens eget schema kommer inte med.
- Lektioner utan lärarsignatur ignoreras.
- Bara de veckor som hämtats kan visas (normalt innevarande + 4 veckor framåt).

## Köra lokalt

Kräver Node.js 20 eller senare och Python 3 (för en enkel webbserver).

```bash
node scripts/fetch.mjs        # hämtar innevarande vecka + 4 veckor framåt
node scripts/fetch.mjs 8      # eller fler veckor framåt
python3 -m http.server 8000 --directory site
```

Öppna sedan <http://localhost:8000>.

Annan skola eller kommun går att välja med miljövariablerna `SKOLA24_HOST`
(t.ex. `varnamo.skola24.se`) och `SKOLA24_UNIT` (skolans namn som det står i Skola24).

## Publicera med GitHub Pages

Under **Settings → Pages**, välj **Source: GitHub Actions**. Därefter publiceras sidan
automatiskt.
