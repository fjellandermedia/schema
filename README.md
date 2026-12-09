# Lektionsfria lärare och lediga salar – Finnvedens gymnasium

Två webbsidor där man anger ett datum och ett tidsintervall och får se
- vilka lärare som är lektionsfria och i tjänst då (`index.html`), och
- vilka salar som är lediga då (`salar.html`),

med schemadata från Skola24.

## Så fungerar det

- `scripts/fetch.mjs` hämtar schemat från Skola24:s API, med samma anrop som Skola24:s egen
  webbvisare gör, och sparar det per vecka i `site/data/`.
  1. Lärarnas signaturer läses från
     [lärarsidan på skolans webbplats](https://www.figy.se/finnvedensgymnasium/kontaktaoss/larare.4.1ed72c1016edb76bccd5f82.html).
     Bara de lärarna visas. Listan läses av varje natt, så nya lärare kommer med automatiskt
     när de läggs in där. En lärare utan signatur på webbplatsen kan inte visas. Går
     webbplatsen inte att läsa samlas signaturerna i stället in från alla klass-, sal- och
     kursscheman i Skola24.
  2. Sedan hämtas varje lärares eget schema med signaturen. Där finns alla lektioner och
     möten (t.ex. "Gemensam tid") och lärarens **arbetstid**, alltså de grå fälten i Skola24.
  3. Lärarnas **ämnen** räknas fram ur kurskoderna, t.ex. MATE1A00X → Matematik, med
     Skolverkets öppna API för ämnes- och kursplaner. Ämnena står i parentes efter signaturen,
     de som läraren har flest lektioner i först. Skolans egna koder som inte finns hos
     Skolverket visas som program eller skolform, t.ex. "PGÄ FT" eller "AGY".
  4. Varje sals schema hämtas, för salsidan.
- `site/` är en statisk sida (HTML/CSS/JS, inget byggsteg) som läser JSON-filerna.
- En GitHub Action (`.github/workflows/pages.yml`) hämtar schemat från innevarande vecka
  till slutet av läsåret varje natt och vid varje push till `main`, och publicerar sidan på
  GitHub Pages. Det tar omkring fem–sex minuter. Den kan också köras för hand under fliken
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

Lärarnas namn publiceras inte, varken på sidan eller i API:t. Under **Inställningar** kan
var och en lägga in namn själv (`Fg Förnamn Efternamn`, en per rad). De sparas bara i den
egna webbläsaren.

## Salsidan

Salarna delas in i **Lediga** och **Bokade**. Allt i salens schema räknas som bokat, även
"Bokad sal" och "Tillfällig bokning".

Salar som inte ska visas för någon står i `site/salar-exkludera.txt`, en per rad, skrivna
exakt som i Skola24. Filen går att redigera direkt på GitHub, och ändringen syns efter
nästa publicering. Under **Inställningar** på salsidan kan var och en dessutom välja bort
fler salar, eller ta tillbaka förvalda. Det sparas bara i den egna webbläsaren.

## API för Power Automate och Power Apps

Datan finns också som JSON-filer, en per skoldag, för till exempel ett flöde i Power
Automate:

- `https://fjellandermedia.github.io/schema/api/v1/larare/ÅÅÅÅ-MM-DD.json`
- `https://fjellandermedia.github.io/schema/api/v1/salar/ÅÅÅÅ-MM-DD.json`
- `https://fjellandermedia.github.io/schema/api/v1/index.json` (vilka datum som finns)

Varje lärare och sal har fältet `tider`, där varje tecken står för fem minuter. Det gör det
lätt att filtrera på ett tidsintervall. Hur filerna ser ut, och färdiga flöden och formler
för Power Apps, beskrivs i [docs/power-automate.md](docs/power-automate.md).

## Begränsningar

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
