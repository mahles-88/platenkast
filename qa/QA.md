# QA-lijst

Vaste controles voor Platenkast. **Auto** draait in `npm run qa` (nagebootste Discogs, ongeveer 15 seconden) of `npm run qa -- --live` (de echte site). **Kijk** beoordeel je zelf op schermbeelden. **Toestel** kan alleen iemand met een echte iPhone.

Een nieuwe functie is pas klaar als hij hier een regel heeft en, waar dat kan, een test in `qa/run.mjs`.

## Elke ronde

| Nr | Wat moet kloppen | Hoe |
| --- | --- | --- |
| A1 | Account maken met e-mail | Auto |
| A2 | Uitloggen, een fout wachtwoord geeft een melding, goed wachtwoord werkt | Auto |
| A3 | Inloggen met Discogs haalt collectie en wantlist binnen | Auto |
| A4 | CSV-download bevat alle platen | Auto |
| A5 | Account verwijderen; daarna kun je niet meer inloggen | Auto |
| A6 | Account vertelt dat IP-adressen kort worden bewaard en wat Apple te zien krijgt | Auto |
| A6 | Na een andere login in hetzelfde tabblad begint alles leeg | Auto |
| A7 | Idem met een half aangepaste kast | Auto |
| A8 | Idem terwijl er nog een foto wordt gelezen | Auto |
| K1 | Vegen schuift door de kast en opent niets per ongeluk | Auto |
| K2 | Eerste tik draait de plaat, tweede tik opent hem | Auto |
| K3 | De hoes vliegt uit de kast en netjes terug | Auto |
| K4 | Met de muis erboven draait de plaat naar voren | Auto |
| K5 | Raster en zoeken in de collectie | Auto |
| P1 | Sterren worden bewaard | Auto |
| P2 | Draaibeurt tellen en ongedaan maken | Auto |
| P3 | Notitie wordt bewaard | Auto |
| P4 | Plaat verwijderen | Auto |
| P5 | Cijfers en draaigeschiedenis kloppen | Auto |
| P6 | Een notitie zonder verbinding gaat niet verloren en wordt alsnog bewaard | Auto |
| P7 | Een onbewaarde notitie blijft van wie hem typte, ook als een ander op hetzelfde tabblad inlogt | Auto |
| P8 | Een geopende plaat in de voorbeeldkast toont geen technische resten zoals "undefined" | Auto |
| Z1 | Zoeken, op de wantlist zetten en aan de collectie toevoegen | Auto |
| Z2 | Foto herkent de plaat en telt één scan af | Auto |
| Z3 | Na 10 scans in een maand is het op | Auto |
| Z4 | Elke scan telt mee in het verbruik van Claude, ook een mislukte | `npm test` |
| C1 | Barcode scannen: "Deze heb je al", jouw exemplaar draait uit de kast en de camera gaat uit | Auto |
| C2 | Een andere persing wordt als andere persing gemeld | Auto |
| C3 | Plaat die je niet hebt: direct toevoegen | Auto |
| C4 | Zonder cameratoestemming een duidelijke melding | Auto |
| W1 | Kooplink naar de juiste persing, met prijs | Auto |
| W2 | Kopen-blok met winkels en prijsverloop over 30 dagen en een jaar | Auto |
| W3 | Gekocht verhuist de plaat van wantlist naar collectie | Auto |
| W4 | Dagelijkse prijsmeting werkt alleen met de sleutel | Auto |
| R1 | Prijsalarm instellen; een ongeldig bedrag geeft uitleg | Auto |
| R2 | Melding bij openen en op de wantlist, met verse prijs en grens | Auto |
| R3 | Na "Gezien" blijft de melding weg, ook na herladen | Auto |
| R4 | Na uitverkocht of een nieuwe grens komt de melding terug | Auto |
| R5 | Alarm uitzetten | Auto |
| R6 | De voorbeeldkast toont een melding | Auto |
| L1 | Fragmenten spelen af en het lopende nummer is zichtbaar | Auto |
| L2 | YouTube-video stopt het fragment | Auto |
| L3 | Sluiten stopt al het geluid | Auto |
| B1 | Beheer toont gebruikers en activiteit | Auto |
| B2 | Beheer toont de waarde van collecties | Auto |
| B3 | Gewone gebruikers komen niet in beheer; ze zien alleen het inlogscherm ervan | Auto |
| B4 | Beheer opent met het beheerwachtwoord, zonder account en zonder platenkast; een fout wachtwoord geeft een melding | Auto |
| B5 | In- en uitloggen bij beheer en bij de platenkast staan los van elkaar | Auto |
| B6 | De pagina voor een nieuw beheerwachtwoord maakt een goede waarde voor Vercel en verstuurt niets | Auto |
| B7 | Beheer toont wanneer er eerder met het beheerwachtwoord is ingelogd | Auto |
| B8 | Verloopt de beheersessie of log je elders uit, dan verdwijnen de gegevens van het scherm | Auto |
| E1 | In de kast naar een vak springen | Auto |
| E2 | Zoeken beweegt de kast naar de plaat en noemt het vak | Auto |
| E3 | Hoes met een vinger naar een vak slepen; zijwaarts vegen bladert alleen; ongedaan maken | Auto |
| E4 | Foto van de kast geeft een voorstel; aanpassen en bewaren werkt | Auto |
| E5 | Foto van een vak zet herkende platen erin en noemt wat niet in je collectie staat | Auto |
| E6 | Bij twijfel kies je zelf; ongedaan maken zet alles terug | Auto |
| E7 | Een ontbrekende plaat van de foto toevoegen; hij komt meteen in het vak | Auto |
| E8 | Een heel lange vaknaam past op de telefoon | Auto |
| E9 | Stapel met de muis slepen, buiten de kast loslaten, en aantikken met het toetsenbord | Auto |
| E10 | Bij elke fotoknop van de kast staat dat Claude van Anthropic de foto leest | Auto |
| S1 | Niets steekt buiten beeld op 320, 360, 390, 768 en 1280 pixels, ook het menu niet | Auto |
| S2 | Elke knop en elk veld heeft een naam voor schermlezers | Auto |
| S3 | Alles werkt met minder beweging ingeschakeld | Auto |
| N1 | Zonder schakelaar geldt de oude stijl; `?stijl=nieuw` zet de nieuwe aan (ook na herladen), `?stijl=oud` weer uit | Auto |
| N2 | Nieuwe stijl: elk tikvlak is minstens 44 px, behalve links in een zin en de vakken van de kast | Auto |
| N3 | Nieuwe stijl: tekst heeft minstens contrast 4,5 | Auto |
| N4 | Nieuwe stijl: hoogstens één rode knop per scherm; bij Toevoegen is dat scannen, boven de kast staat er geen | Auto |
| N5 | Nieuwe stijl: niets steekt buiten beeld op 320, 390 en 1280 pixels | Auto |
| N6 | Nieuwe stijl: bij "minder beweging" beweegt er niets bij het openen en sluiten van een plaat | Auto |
| N7 | Nieuwe stijl: op een iPhone (390 x 664) staan titel, artiest en sterren onder het schap boven het menu | Auto |
| X1 | Geen fouten in de pagina en niets geblokkeerd door het beveiligingsbeleid (verschijnt alleen als het misgaat) | Auto |
| O1 | Echte site is bereikbaar, met de juiste beveiligingsregels | Auto live |
| O2 | Zonder login geen gegevens | Auto live |
| O3 | Testaccount maken | Auto live |
| O4 | Zoeken bij het echte Discogs | Auto live |
| O5 | Wantlist toont een echte prijs | Auto live |
| O6 | Plaat openen, hoes laadt | Auto live |
| O7 | Testaccount is weer verwijderd | Auto live |

## Eén keer per week

| Nr | Wat moet kloppen | Hoe |
| --- | --- | --- |
| V1 | Kast, geopende plaat, wantlist, cijfers en account zien er verzorgd uit op telefoon en laptop | Kijk |
| V2 | Scrollen en animaties lopen vloeiend, zonder sprongen | Kijk |
| V3 | Teksten zijn duidelijk Nederlands, zonder fouten | Kijk |
| V4 | De dagelijkse prijsmeting draaide elke dag (logboek van Vercel) | Kijk |

## Na een grote wijziging

| Nr | Wat moet kloppen | Hoe |
| --- | --- | --- |
| T1 | Vegen, tikken en de animatie op een echte iPhone in Safari | Toestel |
| T2 | Foto maken met de camera; de juiste plaat wordt gevonden | Toestel |
| T6 | Foto van een echte kast en van een vol vak: vorm klopt, ruggen worden herkend | Toestel |
| T8 | Hoezen naar een vak slepen op een echte iPhone; bladeren in de bak blijft vlot | Toestel |
| T3 | Fragmenten van Apple en YouTube zijn er en zijn hoorbaar op een iPhone | Toestel |
| T4 | Koppelen en bijwerken met een echt Discogs-account | Toestel |
| T5 | Knoppen naar bol en Marktplaats geven zinnige resultaten | Toestel |
| T7 | Barcode scannen in Safari op een iPhone: lezen, weigeren van de camera, slecht licht | Toestel |

## Regels

- Een fout melden met: nummer, wat er gebeurde, wat had moeten gebeuren, schermbeeld, en ernst: **hoog** (functie kapot, gegevens weg of open), **midden** (werkt half), **laag** (schoonheidsfout).
- Draai een mislukte test één keer opnieuw. Slaagt hij dan wel, meld hem als wisselvallig.
- Pas een test nooit aan om hem te laten slagen, tenzij het gewenste gedrag echt is veranderd.
- Op de echte site alleen het eigen testaccount gebruiken en dat altijd verwijderen. Geen foto's scannen op de echte site, want dat kost geld.
- Oplossingen gaan naar de branch `testing`. Naar `main` alleen na akkoord.
