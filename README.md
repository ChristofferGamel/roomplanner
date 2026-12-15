# Rumplanlægger

Interaktiv plantegning i browseren. Træk møbler ind i et rum, drej dem, og se
med det samme om der er plads: møbler snapper til vægge og til hinanden, og
bliver røde hvis de støder sammen eller stikker uden for rummet.

Projektet startede som en enkelt stue tegnet efter en håndskitse, men intet af
det er bygget ind i koden. Rummets form, møbellisten, farverne, forslagene og
indstillingerne ligger i **`data/default-plan.json`** og kan rettes i browseren
og gemmes som en fil.

## Kom i gang

```bash
npm run dev     # http://localhost:5173
npm test        # 90 tests, ingen afhængigheder
npm run build   # samler alt til dist/plan.html
```

Der er ingen dependencies. Node 20 eller nyere.

ES-moduler virker ikke over `file://`, så åbn siden via `npm run dev` i stedet
for at dobbeltklikke på `index.html`.

## Sådan bruges den

| Handling | Sådan |
|---|---|
| Læg et møbel ind | Træk det fra listen ind i rummet, eller vælg det og tryk `Enter` |
| Flyt | Træk i møblet |
| Drej | Håndtaget over møblet, `R` for 90°, eller skyderen i panelet |
| Frit drej | Hold `Alt` mens du drejer (ellers snappes der til 15°) |
| Slå snap fra | Hold `Alt` mens du trækker |
| Finjuster | Piletaster (1 enhed), `Shift` + piletaster (10) |
| Dubler / slet | `D` / `Backspace` |
| Fortryd | `Cmd/Ctrl + Z` |

Det valgte møbel viser afstanden til nærmeste væg på alle fire sider, og kan få
tegnet en frizone omkring sig (70 cm som standard).

## Nye møbler

`+ Nyt møbel` i panelet. Navn, bredde, dybde, form og farve — så ligger det i
listen og kan trækkes ind. Blyanten ✎ ved et møbel retter målene på det, og
retter samtidig alle eksemplarer i planen.

Et enkelt eksemplar kan også få sine egne mål under **Valgt møbel** uden at
resten ændres. `Nulstil mål` fører det tilbage til katalogets.

Møbler kan også skrives direkte i planfilen:

```json
{ "id": "reol", "name": "Reol", "w": 200, "h": 35, "shape": "rect", "color": "p6" }
```

Formerne ligger i `src/shapes.js`:

| `shape` | Betydning | Parametre |
|---|---|---|
| `rect` | Rektangel | — |
| `L` | L-form, fx hjørnesofa | `leg` — bendybde |
| `round` | Rund eller oval | — |

En ny form tilføjes ét sted — i `SHAPES` — og dukker automatisk op som
valgmulighed i møbeleditoren. Den skal levere `outline()` (det man ser) og
`parts()` (en eller flere **konvekse** polygoner til kollisionstjek).

**Streger:** et møbel med bredde `0` er en streg langs dybdeaksen (fx en
skillevæg eller en skinne). Den tegnes som en linje, følger placering og
drejning, og giver aldrig rød kollisions- eller uden-for-rummet-advarsel.
Dybden skal stadig være større end 0, og bredden kan ikke overstyres på det
enkelte møbel.

## Rummet

Under **Rummet** kan formen skiftes mellem rektangel, L-form (rektangel med et
hjørne skåret ud, i alle fire hjørner) og egne hjørnepunkter. Målene skrives
direkte ind. `TV`-markeringen på væggen er også data og kan flyttes, omdøbes
eller slettes — og der kan tilføjes flere.

Udsnit, net, stregtykkelser og skriftstørrelser skalerer efter rummets
størrelse, så et lille skur og en stor stue begge ser rigtige ud.

## Planfilen

Hele planen kan hentes som JSON og læses ind igen — rum, farver, møbelliste,
forslag og den aktuelle opstilling i ét. `Nulstil til standard` gendanner
`data/default-plan.json`.

```
{
  "version": 1,
  "room":     { "shape": { … }, "features": [ … ] },
  "palette":  [ { "id": "p1", "name": "Skifferblå", "var": "--pigment-1" }, … ],
  "catalog":  [ { "id": "skab", "w": 180, "h": 45, "shape": "rect", … }, … ],
  "presets":  [ { "id": "A", "name": "…", "items": [ { "type": "skab", "x": 135, "y": 22.5, "rot": 0 } ] } ],
  "settings": { "grid": 50, "snapTolerance": 11, "clearance": 70, … }
}
```

Planen valideres ved indlæsning. En plan der peger på et møbel der ikke findes,
har mål der ikke er tal, eller en rumform der ikke kan tegnes, bliver afvist med
en besked om hvad der er galt — i stedet for at tegne noget forkert.

Farver vælges fra otte nummererede pigmentslots (`--pigment-1` … `--pigment-8`),
som er defineret for både lyst og mørkt tema i `src/styles.css`.

Alt gemmes automatisk i browserens `localStorage` under `roomplanner:plan:v1`.

## Standardplanen

`data/default-plan.json` er den stue projektet startede med, opmålt efter en
håndskitse:

- Rektangel **5,70 × 6,40 m** med et hjørne skåret ud øverst til højre,
  nichen er **3,00 × 2,30 m**. Kontrol: 2,70 + 3,00 = 5,70 og 2,30 + 4,10 = 6,40.
- Gulvareal **29,58 m²**, hovedrum 5,70 × 4,10 m.
- Møbler: skab 180×45, skriveborde 130×60 og 160×80, spisebord 180×90,
  hjørnesofa 250×220 med 90 cm bendybde.
- Tre forslag: **A** spisekrog i nichen, **B** kontor i nichen,
  **C** fri venstrevæg.

`test/reproduce.test.mjs` låser de tal fast. Den tjekker ikke bare at filen kan
læses, men at hvert møbel i hvert forslag står på præcis den koordinat der blev
tegnet — inklusive de afledte mål der er blevet meldt ud: 3,20 m fra sofaens
forkant til TV-væggen, 75 cm mellem skab og spisebord i forslag B, og 90 cm
stoleplads på hver side af spisebordet i forslag A. Rettes planfilen, fejler
testene, og det er meningen.

## Opbygning

```
index.html            siden — bruges både til udvikling og som skabelon for byg
data/default-plan.json standardplanen, eneste kopi
src/geometry.js       ren geometri: areal, punkt-i-polygon, SAT, stråler
src/shapes.js         møbelformer
src/room.js           rumformer
src/model.js          validering, tilstand, historik, lagring, katalog
src/snap.js           snap mod vægge og nabomøbler
src/render.js         SVG-tegning
src/interactions.js   mus, finger, tastatur
src/panels.js         sidepanelet
src/main.js           samler det hele
tools/serve.mjs       statisk server til udvikling
tools/bundle.mjs      pakker alt til én selvbærende HTML-fil
```

Geometrien er skilt fra DOM'en, så det meste kan testes uden browser.
`test/dom-smoke.test.mjs` kører den byggede fil i en lille DOM-attrap og dækker
resten: opstart, tegning, træk, palette, forslag og rumændring.

### Om byg

`npm run build` skriver `dist/plan.html` — én fil uden eksterne kald, hvor CSS,
JavaScript og standardplanen er lagt ind. Filen er et fragment uden
`<!doctype>`/`<html>`/`<body>`, fordi den er beregnet til at blive hostet et sted
der selv leverer skelettet.

`tools/bundle.mjs` er en meget lille bundter og stiller derfor krav til kildekoden:

- kun `import { a, b } from './fil.js';` på én linje
- kun `export function|const|let|var|class` — ingen `export default` eller `export { }`
- navne på øverste niveau skal være entydige på tværs af moduler

Brydes en regel, stopper byggeriet med en forklarende fejl i stedet for at lave
en fil der ikke virker. `test/bundle.test.mjs` tjekker reglerne og at resultatet
er selvbærende.

## Licens

MIT.
