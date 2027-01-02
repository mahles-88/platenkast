# Afspraken voor Platenkast

## Branches
- `main` is de echte site (platenkast.mahles.nl). Elke push gaat meteen live.
- `testing` is de testsite (test.platenkast.mahles.nl): `main` plus alles wat nog op akkoord wacht.
- Elke functie of reparatie krijgt een eigen branch `claude/<onderwerp>`, gemaakt vanaf `origin/main`. Eén onderwerp per branch, zodat je functies los van elkaar live kunt zetten.

## Van idee naar live
1. Maak de branch vanaf `origin/main`. Bouw, met een regel in `qa/QA.md` en een test in `qa/run.mjs` voor wat nieuw is.
2. `npm test` en `npm run qa` moeten slagen. Voeg de branch dan samen in `testing` en laat de gebruiker hem daar proberen.
3. Live zetten gebeurt alleen na akkoord van de gebruiker voor die functie. Voeg dan `origin/main` samen in de functiebranch (nooit `testing`, want daar zit ook ander werk in), draai alle tests opnieuw en wacht tot de controle "Alle functies" op GitHub groen is.
4. Zet precies die commit op `main`: `git push origin HEAD:main`. Wordt dat geweigerd omdat `main` verder is, begin dan weer bij stap 3. Nooit forceren.
5. Controleer de echte site met `npm run qa -- --live` en voeg `main` samen in `testing`.

Meerdere functies live? Eén voor één, met stap 3 tot en met 5 per functie.

## Als het live misgaat
Zet eerst de vorige versie terug (Vercel, Deployments, Instant Rollback, of `git revert` op `main`), zoek daarna pas de oorzaak. Na een Instant Rollback zet Vercel nieuwe versies niet vanzelf live; dat moet je daar weer aanzetten.

## Database
- Migraties draaien bij het live zetten en worden nooit teruggedraaid. Voeg alleen toe; de vorige versie van de app moet blijven werken. Niets verwijderen of hernoemen.
- Kies het eerste nummer dat op geen enkele branch is gebruikt (`git log --all --name-only -- migrations`). Wijzig nooit een migratie die al op `testing` of `main` staat.

## Altijd
- De repo is openbaar: geen sleutels, persoonsgegevens of onopgeloste lekken in code, commits of branches.
- Pas een test nooit aan om hem te laten slagen, tenzij het gewenste gedrag echt is veranderd.
- Andere threads werken tegelijk: haal eerst op en overschrijf nooit hun werk.
- Elke aanroep van Claude telt mee met `countClaude` uit `src/usage.js`, direct na het antwoord. Anders kloppen de kosten op het dashboard niet.
- Teksten in de app zijn Nederlands. Mobiel gaat voor.
- Verander je iets dat de gebruiker ziet, doe dan eerst de toets in `qa/DESIGN.md`.
