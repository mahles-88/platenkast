# Ontwerp

De app ziet er nog niet zo uit. De overstap gebeurt in één eigen branch. Gebruik tot die tijd in andere branches de bestaande kleuren en knoppen, maar houd je al wel aan de toets hieronder.

## Toets voor elke nieuwe functie
1. Kan er iets weg?
2. Blijft de kast het belangrijkst?
3. Staat er hoogstens één rode knop op het scherm?
4. Zijn alle tikvlakken minstens 44 px?
5. Werkt het op een kleine iPhone, met één duim?
6. Klopt het ook zonder beweging en zonder kleur?

## Merk
- Belofte: je eigen platenkast, om in te bladeren waar je ook bent.
- Rustig, tastbaar, eerlijk. Korte, gewone zinnen die zeggen wat er gebeurt, zonder uitroepteken.
- Het logo is zwart op licht of wit op rood, minstens 20 px hoog. Niet uitrekken, kantelen of over hoezen zetten. Het app-icoon is rood met een wit logo.

```svg
<svg viewBox="23.5 22 73 76" fill="currentColor"><path d="M23.5 22h8v76h-8zM35.5 22h14v76h-14z"/><path fill-rule="evenodd" d="M53.5 25.60A29 29 0 1 1 53.5 76.40zM67.5 42a9 9 0 1 0 .01 0z"/></svg>
```

## Kleur
| Naam | Kleur | Waarvoor |
| --- | --- | --- |
| Zilver | `#e4e5e5` | Achtergrond |
| Wit | `#ffffff` | Velden en foutmeldingen |
| Zwart | `#1a1a1a` | Tekst, logo, sterren, iconen |
| Grijs | `#555757` | Bijzaken en randen van velden |
| Lijn | `#cdcfcf` | Lijnen en rustige vlakken |
| Rood | `#c8201a` | Alleen de belangrijkste knop en het app-icoon |

Rood betekent nooit "fout". Een fout is een zwart teken met duidelijke tekst op wit. Korte melding: zwart met witte tekst. Verwijderen is een omlijnde knop die eerst om bevestiging vraagt. Tekst heeft minstens contrast 4,5.

## Letter, ruimte en vorm
- Archivo (SIL OFL), in 34, 28, 20, 16 en 14 px. Nooit kleiner, behalve op de ruggen in de kast. Koppen: dikte 650, breedte 88%, letterafstand -.025em.
- Witruimte: 4, 8, 16, 24, 40 of 64 px.
- Knoppen en velden zijn 48 px hoog. Knoppen, velden en meldingen hebben hoek 6. Hoezen zijn recht.
- Geen schaduw, behalve bij een plaat die uit de kast komt. Geen kleurverloop, geen kopjes in hoofdletters, geen emoji als icoon.

## Beweging
- Plaat openen 0,9 s, terugzetten 0,7 s langs dezelfde weg, paneel of kast 0,4 s, knop 0,2 s.
- Niets beweegt uit zichzelf, behalve een draaiende plaat en het wachten op iets.
- Bij "minder beweging" verschijnt alles meteen.
