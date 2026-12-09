# API för Power Automate och Power Apps

Samma data som webbsidorna använder finns också som JSON-filer, en fil per skoldag.
Filerna byggs om varje natt av GitHub Actions och täcker resten av läsåret.

| Adress | Innehåll |
|---|---|
| `https://fjellandermedia.github.io/schema/api/v1/index.json` | Vilka datum som finns och när datan senast hämtades |
| `https://fjellandermedia.github.io/schema/api/v1/larare/2026-12-09.json` | Alla lärare den dagen |
| `https://fjellandermedia.github.io/schema/api/v1/salar/2026-12-09.json` | Alla salar den dagen |

Datum skrivs `ÅÅÅÅ-MM-DD`. Helger, lov och passerade datum saknas, och då svarar adressen
med 404. Ingen inloggning behövs.

## Filernas innehåll

Lärarfilen har en lista `larare` med en post per lärare:

```json
{
  "signatur": "Fg",
  "namn": "Gabriel Fjellander",
  "amnen": "Matematik, Svenska",
  "arbetstidISkola24": true,
  "arbetstid": [{ "fran": "07:45", "till": "11:30" }, { "fran": "12:00", "till": "14:30" }],
  "tider": "---------------------AAAAAAAAAAAAAAAAAAAAAAAAAAAAAALLLLLLLLLLLAAAA------AA…",
  "ledigt": [{ "fran": "07:45", "till": "10:15", "typ": "A" }, …],
  "lektioner": [{ "fran": "10:15", "till": "11:10", "kurs": "MATE1A00X", "grupp": "BAVF26/MATE1A00X", "sal": "T205" }, …]
}
```

Salsfilen har en lista `salar`:

```json
{
  "sal": "A193",
  "exkluderad": false,
  "tider": "FFFFFFFFFFFFFFFFFFFFFFFFFFFFBBBBBBBBBBBBBBBB…",
  "ledigt": [{ "fran": "06:00", "till": "08:20" }, …],
  "bokningar": [{ "fran": "08:20", "till": "09:40", "kurs": "…", "larare": "…", "grupp": "…" }, …]
}
```

`exkluderad` är sann för salar som står i `site/salar-exkludera.txt`, alltså de salar som
är bortvalda som förval på salsidan.

### Fältet `tider`

`tider` gör det enkelt att filtrera i ett flöde. Det är en textsträng med ett tecken per
5 minuter från 06:00 till 20:00, alltså 168 tecken. Tecknet på plats 0 gäller 06:00–06:05,
plats 1 gäller 06:05–06:10 och så vidare.

| Tecken | Lärare | Sal |
|---|---|---|
| `A` | Lektionsfri och i tjänst enligt arbetstiden i Skola24 | |
| `U` | Lektionsfri, men arbetstiden är uppskattad (läraren har ingen arbetstid i Skola24) | |
| `L` | Har lektion (APL räknas som upptagen) | |
| `-` | Inte i tjänst | |
| `F` | | Ledig |
| `B` | | Bokad |

En lärare är alltså ledig och i tjänst under hela intervallet om delsträngen för
intervallet bara innehåller `A` och `U`. En sal är ledig om delsträngen saknar `B`.

Den uppskattade arbetstiden är 08:00–16:30, utvidgad till dagens första och sista lektion.
Det är samma standard som på webbsidan. Lärare utan lektioner och utan arbetstid i Skola24
räknas inte som i tjänst.

## Flöde: lediga lärare

Flödet nedan tar emot datum, starttid och sluttid från en app. Det svarar med de lärare som
är lediga och i tjänst under hela intervallet. Flödet använder åtgärden **HTTP**, som är en
premiumåtgärd (se [Licenser](#licenser)).

Byt namn på åtgärderna exakt som här: uttrycken hänvisar till namnen. Skriv uttrycken i
fliken **Uttryck** (Expression), inte som vanlig text.

1. **Utlösare: När Power Apps anropar ett flöde (V2)** (When Power Apps calls a flow (V2))
   med tre textindata, i den här ordningen:
   - `Datum`, till exempel `2026-12-09`. Den får det interna namnet `text`.
   - `Fran`, till exempel `09:00`. Den får det interna namnet `text_1`.
   - `Till`, till exempel `10:30`. Den får det interna namnet `text_2`.

   Om du lägger till dem i en annan ordning får de andra namn. Kontrollera namnen i
   utlösarens utdata och justera uttrycken.

2. **HTTP**, med namnet `Dagfil`.
   - Metod: `GET`
   - URI: `https://fjellandermedia.github.io/schema/api/v1/larare/@{triggerBody()['text']}.json`

3. **Skriv** (Compose), med namnet `Dag`. Klicka **…** → **Konfigurera körning efter**
   (Configure run after) och kryssa i både *lyckas* och *misslyckades*. Då går det inte
   sönder när datumet saknas.
   ```
   if(equals(outputs('Dagfil')?['statusCode'], 200), body('Dagfil'), json('{"larare":[]}'))
   ```

4. **Skriv**, med namnet `Start`. Detta är startens plats i `tider`.
   ```
   div(sub(add(mul(int(first(split(triggerBody()['text_1'], ':'))), 60), int(last(split(triggerBody()['text_1'], ':')))), 360), 5)
   ```

5. **Skriv**, med namnet `Slut`. Detta är platsen direkt efter intervallet. En sluttid
   mitt i en femminutersruta avrundas uppåt.
   ```
   div(add(sub(add(mul(int(first(split(triggerBody()['text_2'], ':'))), 60), int(last(split(triggerBody()['text_2'], ':')))), 360), 4), 5)
   ```

6. **Skriv**, med namnet `Langd`.
   ```
   sub(outputs('Slut'), outputs('Start'))
   ```

7. **Filtrera matris** (Filter array), med namnet `Lediga`.
   - Från: `outputs('Dag')?['larare']`
   - Klicka **Redigera i avancerat läge** och klistra in:
   ```
   @equals(replace(replace(substring(item()?['tider'], outputs('Start'), outputs('Langd')), 'A', ''), 'U', ''), '')
   ```

8. **Välj** (Select), med namnet `Resultat`.
   - Från: `body('Lediga')`
   - Mappning, med nyckeln till vänster och uttrycket till höger:

   | Nyckel | Uttryck |
   |---|---|
   | `signatur` | `item()?['signatur']` |
   | `namn` | `item()?['namn']` |
   | `amnen` | `item()?['amnen']` |
   | `kategori` | `if(contains(substring(item()?['tider'], outputs('Start'), outputs('Langd')), 'U'), 'Uppskattad arbetstid', 'I tjänst enligt Skola24')` |
   | `ledigFran` | se nedan |
   | `ledigTill` | se nedan |

   `ledigFran` och `ledigTill` anger hela den lediga perioden som intervallet ligger i.
   Den kan börja före och sluta efter det sökta intervallet.

   `ledigFran`:
   ```
   formatDateTime(addMinutes('2000-01-01T06:00:00Z', mul(5, max(lastIndexOf(concat('L', substring(item()?['tider'], 0, outputs('Start'))), 'L'), lastIndexOf(concat('-', substring(item()?['tider'], 0, outputs('Start'))), '-')))), 'HH:mm')
   ```

   `ledigTill`:
   ```
   formatDateTime(addMinutes('2000-01-01T06:00:00Z', mul(5, add(outputs('Slut'), min(indexOf(concat(substring(item()?['tider'], outputs('Slut'), sub(168, outputs('Slut'))), 'L'), 'L'), indexOf(concat(substring(item()?['tider'], outputs('Slut'), sub(168, outputs('Slut'))), '-'), '-'))))), 'HH:mm')
   ```

9. **Svara på en PowerApp eller ett flöde** (Respond to a PowerApp or flow). Lägg till
   en textutdata med namnet `svar` och uttrycket:
   ```
   string(body('Resultat'))
   ```

Svaret blir en JSON-text som till exempel ser ut så här:

```json
[{"signatur":"Fg","namn":"Gabriel Fjellander","amnen":"Matematik, Svenska","kategori":"I tjänst enligt Skola24","ledigFran":"07:45","ledigTill":"10:15"}]
```

Tiderna måste ligga mellan 06:00 och 20:00, och sluttiden måste vara senare än
starttiden. Annars misslyckas `substring` i steg 7. Kontrollera det gärna i appen innan
flödet körs.

## Flöde: lediga salar

Flödet för salar har samma steg som flödet för lärare, med följande ändringar:

- **Dagfil**, URI:
  `https://fjellandermedia.github.io/schema/api/v1/salar/@{triggerBody()['text']}.json`
- **Dag**:
  `if(equals(outputs('Dagfil')?['statusCode'], 200), body('Dagfil'), json('{"salar":[]}'))`
- **Lediga**, Från: `outputs('Dag')?['salar']`. Villkoret i avancerat läge:
  ```
  @and(not(contains(substring(item()?['tider'], outputs('Start'), outputs('Langd')), 'B')), not(item()?['exkluderad']))
  ```
  Ta bort `not(item()?['exkluderad'])` om även de bortvalda salarna ska visas.
- **Resultat**, mappning:

  | Nyckel | Uttryck |
  |---|---|
  | `sal` | `item()?['sal']` |
  | `ledigFran` | `formatDateTime(addMinutes('2000-01-01T06:00:00Z', mul(5, lastIndexOf(concat('B', substring(item()?['tider'], 0, outputs('Start'))), 'B'))), 'HH:mm')` |
  | `ledigTill` | `formatDateTime(addMinutes('2000-01-01T06:00:00Z', mul(5, add(outputs('Slut'), indexOf(concat(substring(item()?['tider'], outputs('Slut'), sub(168, outputs('Slut'))), 'B'), 'B')))), 'HH:mm')` |

## I Power Apps

Lägg till flödet i appen via **Power Automate** i vänstermenyn. Om flödet heter
`LedigaLarare` kan en knapp göra så här:

```
Set(varSvar, LedigaLarare.Run(Text(dpDatum.SelectedDate, "yyyy-mm-dd"), txtFran.Text, txtTill.Text).svar);
ClearCollect(colLediga,
    ForAll(Table(ParseJSON(varSvar)),
        {
            Signatur: Text(ThisRecord.Value.signatur),
            Namn: Text(ThisRecord.Value.namn),
            Amnen: Text(ThisRecord.Value.amnen),
            Kategori: Text(ThisRecord.Value.kategori),
            LedigFran: Text(ThisRecord.Value.ledigFran),
            LedigTill: Text(ThisRecord.Value.ledigTill)
        }
    )
)
```

Om Power Apps körs med svenska som språk skriver du `;` mellan argument och `;;` mellan
formler, i stället för `,` och `;`:

```
Set(varSvar; LedigaLarare.Run(Text(dpDatum.SelectedDate; "yyyy-mm-dd"); txtFran.Text; txtTill.Text).svar);;
ClearCollect(colLediga; ForAll(Table(ParseJSON(varSvar)); { Signatur: Text(ThisRecord.Value.signatur); Namn: Text(ThisRecord.Value.namn); Amnen: Text(ThisRecord.Value.amnen); Kategori: Text(ThisRecord.Value.kategori); LedigFran: Text(ThisRecord.Value.ledigFran); LedigTill: Text(ThisRecord.Value.ledigTill) }))
```

Visa sedan `colLediga` i ett galleri, till exempel med
`ThisItem.Signatur & " (" & ThisItem.Amnen & ")"` som rubrik och
`ThisItem.LedigFran & "–" & ThisItem.LedigTill` som undertext.

## Licenser

HTTP-åtgärden är en premiumåtgärd. När ett flöde startas från en app används licensen hos
den som kör appen. Därför behöver alla som ska använda appen en premiumlicens för Power
Apps eller Power Automate.

Utan premium går det att hämta filen med standardåtgärder i OneDrive för företag:

1. **Ladda upp fil från URL** (Upload file from URL): ange filens adress och en målmapp.
   Välj att skriva över filen.
2. **Hämta filinnehåll** (Get file content) för den uppladdade filen.
3. Sätt in steget **Dag** med `json(base64ToString(body('Hämta_filinnehåll')?['$content']))`.
   Resten av flödet är som ovan.

Den varianten är inte provkörd. Den kräver dessutom att en saknad dag hanteras på något
annat sätt, eftersom uppladdningen då misslyckas.

## Bra att veta

- Datan är lika färsk som den senaste nattliga körningen; se `uppdaterad` i filerna.
  Ändringar i Skola24 under dagen syns först nästa natt.
- Svaret cachas i upp till 10 minuter hos GitHub Pages.
- Lärarlistan och de uppskattade arbetstiderna följer samma regler som webbsidan. Se
  README för detaljerna.
