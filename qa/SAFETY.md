# Veiligheidslijst

Vaste controles op beveiliging en privacy van Platenkast. Dit gaat alleen over de eigen site, code en instellingen.

## Elke week

| Nr | Wat moet kloppen | Waar kijken |
| --- | --- | --- |
| G1 | Geen sleutels of wachtwoorden in de code of in de geschiedenis van GitHub; de repo is openbaar | `git log -p --all`, `.gitignore` |
| G2 | Geen bekende lekken in gebruikte pakketten | `npm audit --omit=dev` |
| G3 | Elke API-route vraagt om een login, behalve inloggen, account maken, uitloggen, `me` en de dagelijkse meting met sleutel. Bij beheer zijn alleen inloggen, uitloggen en `admin/session` (zegt of je binnen bent) open | `src/index.js` |
| G4 | Een gebruiker kan niets lezen, wijzigen of verwijderen van een ander: elke databasevraag filtert op de ingelogde gebruiker | `src/*.js`, met twee testaccounts in de demo |
| G5 | Beheer is alleen open met een beheersessie, nooit met een gewoon account (ook niet met `is_admin`, een oude kolom die niets meer doet), bij elk verzoek gecontroleerd op de server. De beheersessie staat los van gewone sessies, duurt 8 uur en vervalt bij een nieuw wachtwoord. Zonder geldige `ADMIN_PASSWORD_HASH` is inloggen dicht | `src/admin.js`, `src/admin-login.js`, `test/admin-login.test.js` |
| G6 | Beveiligingsregels (CSP, nosniff, frame-ancestors) staan aan op de echte site en zijn niet ruimer geworden. `'wasm-unsafe-eval'` hoort erbij, voor de barcodescanner; `'unsafe-eval'` en `'unsafe-inline'` niet | `vercel.json`, antwoord van de site |
| G7 | De testsite vraagt om de Vercel-login en staat niet in zoekmachines | test.platenkast.mahles.nl |
| G8 | Wachtwoorden zijn gehasht, Discogs-toegang is versleuteld, sessies verlopen | `src/security.js`, `src/auth.js` |
| G9 | Cookies zijn HttpOnly, Secure en SameSite (die van beheer Strict, en alleen voor `/api/admin`); wijzigen kan alleen vanaf de eigen site | `src/http.js`, `src/index.js` |
| G10 | Inlogpogingen en foto's zijn begrensd. Bij beheer per kwartier 10 per adres en 50 in totaal; een toestel waarop al eens goed is ingelogd telt apart, zodat niemand de eigenaar kan buitensluiten | `src/auth.js`, `src/admin-login.js`, `src/identify.js` |
| G11 | Tekst van gebruikers, Discogs en Claude wordt nooit als code op de pagina gezet | `public/*.js` |
| G12 | Databasevragen gebruiken parameters; alleen vaste waarden staan in de tekst zelf | `src/*.js` |
| G13 | Logboeken en foutmeldingen bevatten geen sleutels of persoonsgegevens | `src/*.js`, logboek van Vercel |

## Eén keer per maand

| Nr | Wat moet kloppen | Waar kijken |
| --- | --- | --- |
| G14 | AVG: alleen bewaren wat nodig is, activiteit en tijdstippen van beheerlogins (zonder IP-adres) na 90 dagen weg, account verwijderen wist alles, de app vertelt wat er wordt bewaard | `migrations/`, `src/admin.js`, scherm Account |
| G15 | Foto's gaan alleen naar Anthropic en worden niet bewaard | `src/identify.js` |
| G16 | Voorwaarden van Discogs, Apple, YouTube en Anthropic: is er iets veranderd of antwoord gekomen? | voorwaarden van de diensten |
| G17 | Sleutels: welke zijn oud of ooit gedeeld en moeten worden vervangen? | namen en datums in Vercel, nooit de waarden |
| G18 | Er is een recente reservekopie of herstelpunt van de database | Turso |
| G19 | Meegeleverde bestanden van anderen zijn gelijk aan het origineel op npm en hebben geen bekende lekken; `npm audit` ziet ze niet, want ze staan niet in `package.json` | `public/vendor/`, naast `npm pack` en `npm audit` van dezelfde versie |

## Regels

- Ernst: **kritiek** (gegevens of sleutels liggen open; meteen melden), **hoog**, **midden**, **laag**. Meld alleen wat is aangetoond, met de plek in de code.
- De repo is openbaar: zet een lek dat nog niet is opgelost nooit in een issue, commit, branch of bestand. Meld het alleen in de chat.
- Nooit sleutels of persoonsgegevens van gebruikers tonen, ook niet in de chat. Geen belastingstests, geen wachtwoorden raden op de echte site, geen accounts van anderen openen.
- Sleutels vervangen, toegang wijzigen en live zetten doet of beslist de eigenaar.
