# Lektionsfria lärare – Finnvedens gymnasium

En webbsida där man anger ett datum och ett tidsintervall och får se vilka lärare som är
lektionsfria då, med schemadata från Skola24.

## Så fungerar det

- `scripts/fetch.mjs` hämtar schemat från Skola24:s API, med samma anrop som Skola24:s egen
  webbvisare gör, och sparar det per vecka i `site/data/`.
  1. Skolan listar inte sina lärare. Därför samlas lärarnas signaturer först in från alla
     klass-, sal- och kursscheman.
  2. Sedan hämtas varje lärares eget schema med signaturen. Där finns alla lektioner och
     möten (t.ex. "Gemensam tid") och lärarens **arbetstid**, alltså de grå fälten i Skola24.
  3. Lärarnas **ämnen** räknas fram ur kurskoderna, t.ex. MATE1A00X → Matematik, med
     Skolverkets öppna API för ämnes- och kursplaner. Ämnena står i parentes efter signaturen,
     de som läraren har flest lektioner i först. Skolans egna koder som inte finns hos
     Skolverket visas som program eller skolform, t.ex. "PGÄ FT" eller "AGY".
- `site/` är en statisk sida (HTML/CSS/JS, inget byggsteg) som läser JSON-filerna.
- En GitHub Action (`.github/workflows/pages.yml`) hämtar schemat från innevarande vecka
  till slutet av läsåret varje natt och vid varje push till `main`, och publicerar sidan på
  GitHub Pages. Det tar omkring fem minuter. Den kan också köras för hand under fliken
  **Actions**.

## Hur lärarna delas in

För den valda tiden hamnar varje lärare i en av grupperna:

| Grupp | Betyder |
| --- | --- |
| **Lektionsfria och i tjänst** | Ingen lektion eller inget möte, och hela tiden ligger inom lärarens arbetstid i Skola24. |
| **Lektionsfria – arbetstid saknas i Skola24** | Läraren har ingen arbetstid inlagd. Tiden ligger mellan två lektioner, eller inom standardarbetstiden en dag med lektioner. |
| Lektionsfria, men bara delvis i tjänst | Tiden ligger delvis utanför arbetstiden (t.ex. över lunch). |
| Har lektion eller möte | Något i lärarens schema överlappar tiden. |
| Inte i tjänst | Tiden ligger utanför lärarens arbetstid. |
| Arbetstid saknas och inga lektioner denna dag | Går inte att avgöra. |

Ungefär två tredjedelar av lärarna har arbetstid inlagd i Skola24. För de övriga används
en standardarbetstid som ställs in under **Inställningar** (förvalt 08:00–16:30).

APL räknas som upptagen tid, precis som lektioner och möten. Det går att stänga av under
**Inställningar**.

Skola24 visar bara lärarnas signaturer. Under **Inställningar** kan man skriva in namn
(`Hgi Hanna Gidlund`, en per rad). Namnen sparas bara i den egna webbläsaren.

## Begränsningar

- En lärare som inte står på någon lektion i klass-, sal- eller kursschemana under de två
  första veckorna med lektioner hittas inte.
- Bara innevarande läsår kan visas. Skola24 publicerar nästa läsår först när det närmar sig,
  och då kommer det med automatiskt.

## Köra lokalt

Kräver Node.js 20 eller senare och Python 3 (för en enkel webbserver).

```bash
node scripts/fetch.mjs        # hämtar resten av läsåret
node scripts/fetch.mjs 2      # eller bara innevarande vecka + 2 veckor framåt
python3 -m http.server 8000 --directory site
```

Öppna sedan <http://localhost:8000>.

Annan skola eller kommun går att välja med miljövariablerna `SKOLA24_HOST`
(t.ex. `varnamo.skola24.se`) och `SKOLA24_UNIT` (skolans namn som det står i Skola24).

## Publicera med GitHub Pages

Under **Settings → Pages**, välj **Source: GitHub Actions**. Därefter publiceras sidan
automatiskt.
