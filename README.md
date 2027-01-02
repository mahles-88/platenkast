# Platenkast

Live op https://platenkast.mahles.nl. Elke push naar `main` gaat vanzelf online via Vercel.

Je platencollectie in de browser. Maak een account met e-mail of log in met Discogs, blader door je kast, geef sterren, houd een wantlist bij en noteer wat je draait.

- Collectie, ratings en wantlist lopen gelijk met Discogs zodra je koppelt. Notities en draaibeurten staan alleen hier.
- In de winkel scan je een barcode of zoek je op tekst, en zie je of je de plaat al hebt, een andere persing hebt of hem op je wantlist hebt staan. Scannen gebeurt op je eigen toestel en kost geen foto's.
- Zonder koppeling werkt alles lokaal; later kun je die platen alsnog op Discogs zetten.
- Bouw je eigen kast na met één foto en zet per vak de platen erin met nog een foto. Claude leest de foto's; ze worden niet bewaard. Herkende platen worden alleen vergeleken met je eigen collectie.
- Deel je kast in zoals thuis: sleep hoezen of hele stapels (per genre, artiest, label) naar een vak en laat de kast naar een vak of plaat bewegen. De indeling staat alleen in Platenkast, niet in de mappen van Discogs.

- Zet een prijsalarm op een plaat op je wantlist: staat hij op Discogs te koop voor jouw bedrag of minder, dan zie je een melding in de app. Zonder verzendkosten, en los van de staat van de plaat.
- Open een plaat om fragmenten van Apple Music of video's van YouTube te beluisteren. De browser zoekt daarvoor artiest en titel op bij Apple; YouTube laadt pas als je op een video klikt.

## Proberen

Zonder installatie: open `/#/voorbeeld` op de site. Lokaal, zonder sleutels; de demo gebruikt een nagebootste Discogs met verzonnen data:

    npm install
    npm run demo

Tests: `npm test`. Lokaal met de echte Discogs: kopieer `.env.example` naar `.env`, vul hem in en draai `npm run dev`.

## Online zetten (Vercel)

1. Koppel deze repo aan een Vercel-project.
2. Voeg onder Storage een Turso-database toe en verbind die met het project (`TURSO_DATABASE_URL` en `TURSO_AUTH_TOKEN`).
3. Maak een app op https://www.discogs.com/settings/developers en zet `DISCOGS_KEY` en `DISCOGS_SECRET` als environment variables.
4. Zet `TOKEN_KEY` (`openssl rand -base64 32`). Verander die later niet: gekoppelde accounts moeten dan opnieuw koppelen.
5. Stel het beheerwachtwoord in, zie hieronder.
6. Deploy. De build voert de migraties uit.

## Beheer

Beheer staat op `/#/beheer` en heeft een eigen wachtwoord, los van Discogs en van je eigen account. Je blijft 8 uur ingelogd. Bovenaan zie je wanneer er eerder met het beheerwachtwoord is ingelogd (alleen het tijdstip, 90 dagen bewaard).

Instellen of vergeten:

1. Open `/#/beheer/wachtwoord`, laat een wachtwoord verzinnen en bewaar het in je wachtwoordbeheerder. De pagina maakt er een hash van, in je browser; er wordt niets verstuurd.
2. Zet die hash in Vercel als `ADMIN_PASSWORD_HASH`. Voor de echte site bij Production, voor de testsite bij Preview met branch `testing`. Gebruik twee verschillende wachtwoorden.
3. Zet de site opnieuw online (Redeploy). Alle oude beheersessies vervallen dan.

Ontbreekt de hash of klopt hij niet, dan blijft beheer dicht; dat staat dan in het logboek van Vercel. Na te veel pogingen moet je een kwartier wachten. Een browser waarin je al eens hebt ingelogd heeft een eigen teller, dus pogingen van anderen houden je daar niet tegen.

De oude weg werkt voorlopig ook nog: een account dat beheerder is, opent beheer via Account. Dat word je één keer, door ingelogd `/#/beheer/CODE` te openen; `ADMIN_CODE_HASH` is de SHA-256 van die code.

## Testen

De werkwijze met branches en live zetten staat in `CLAUDE.md`. Nieuwe dingen gaan eerst naar de branch `testing`. Die staat op https://test.platenkast.mahles.nl, met een eigen database, dus accounts en platen staan los van de echte site. Koppelen met Discogs gaat daar wel naar je echte Discogs-account. Na akkoord gaat alleen die ene functie naar `main`. De dagelijkse prijsmeting draait alleen op de echte site; op de testsite wordt gemeten als je de wantlist opent. Een alarm meet ook zodra je het instelt: kies een bedrag boven de huidige prijs en de melding komt meteen.

De vaste controles staan in `qa/QA.md` (functies) en `qa/SAFETY.md` (veiligheid en privacy). `npm run qa` test alle functies in een browser, `npm run qa -- --live` de echte site.

## Opbouw

- `api/index.js`: de Vercel-functie, met de code in `src/`
- `public/`: de interface, zonder framework of buildstap
- `public/previews.js`: zoekt fragmenten bij Apple, vanuit de browser van de bezoeker
- `public/shelf.js`: het 3D-schap, met CSS-transforms op gewoon horizontaal scrollen
- `public/scanner.js`: leest barcodes; waar de browser dat niet zelf kan, zoals op de iPhone, laadt hij bij het scannen ZXing uit `public/vendor/` (ongewijzigd uit npm, licentie erbij)
- `public/match.js`: vergelijkt zoekresultaten met je kast, op het master-nummer van Discogs of anders op artiest en titel
- `public/drag.js`: hoezen oppakken en neerleggen met vinger of muis
- `public/cabinet.js` en `src/recognize.js`: de eigen kast in 3D, en het lezen en vergelijken van foto's daarvoor (samen met zoeken op foto hoogstens $ 0,90 per gebruiker per maand, zie `src/usage.js`)
- `public/sections.js` en `src/sections.js`: de vakken van de kast. Een plek hoort bij één exemplaar en blijft bewaard als dat bij een synchronisatie verdwijnt en later terugkomt
- `src/admin.js`: beheerpagina en activiteiten (90 dagen bewaard)
- `src/admin-login.js`: de losse login voor beheer; `public/adminhash.js` maakt de hash in de browser
- `src/prices.js`: meet dagelijks, in 8 rondes van 50 platen, de laagste vraagprijs op Discogs voor platen op wantlists, voor het verloop over 30 dagen en een jaar
- `src/alerts.js`: het prijsalarm. Een melding toont alleen een bedrag dat hooguit tien minuten eerder bij Discogs is opgehaald. Platen met een alarm gaan voor in elke meetronde, met hooguit 40 van de 50 plekken
- `scripts/hosting.mjs`: verzamelt verbruik, snelheid en kosten voor het hostingdashboard
- `migrations/`: databaseschema
- `scripts/mock-discogs.js`: de nagebootste Discogs voor demo en tests

## Nog niet

- E-mailadressen worden niet geverifieerd en er is geen wachtwoordherstel. Gekoppelde gebruikers kunnen altijd met Discogs inloggen.
- Scannen is nog niet op een echte iPhone getest.
- De winkelcheck heeft internet nodig, en herkent alleen barcodes die op Discogs staan.
- Platen zonder master-nummer vergelijken we op naam; dan staat er "lijkt op". Voor gekoppelde accounts komt het nummer binnen bij de volgende keer bijwerken.
