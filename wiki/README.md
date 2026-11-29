# Pokelandia · wiki pro vývoj

Rozcestník pro další práci na aplikaci. Popisuje stav kódu a rozhraní k 22. 11. 2026, po úklidu UI/UX. Návod ke spuštění, provozu a datům je v [README.md](../README.md), pravidla vzhledu v [design/DESIGN-SYSTEM.md](../design/DESIGN-SYSTEM.md).

| Dokument | Co v něm najdeš |
|---|---|
| [obrazovky.md](obrazovky.md) | Všechny obrazovky s routou, modulem a snímky z telefonu a desktopu, před úklidem a po něm |
| [architektura.md](architektura.md) | Jak je aplikace poskládaná: frontend, server, data, testy, nasazení |
| [vyvoj.md](vyvoj.md) | Jak spustit vývojový server, testy a snímkování; pravidla pro souběžnou práci více relací |
| [ux-uklid-2026-11-22.md](ux-uklid-2026-11-22.md) | Co nezávislé recenze našly, co se opravilo, co čeká na rozhodnutí a co zůstává v zásobníku |
| [review/](review/) | Plné texty čtyř nezávislých recenzí (telefon A a B, desktop, inventura kódu) |
| [screenshots/](screenshots/) | Snímky po bězích: `2026-11-22-pred` (před úklidem), `2026-11-22-po` (po úklidu) |

## Jak wiki udržovat

- Po větší změně rozhraní spusť snímkování do nové složky `screenshots/<datum>-<popis>` a obnov [obrazovky.md](obrazovky.md) (postup je ve [vyvoj.md](vyvoj.md)). Starší běhy nech pro porovnání.
- Rozhodnutí o rozhraní zapisuj do nového souboru `ux-<téma>-<datum>.md`, ne do recenzí. Recenze jsou záznam toho, co recenzent viděl.
- Snímky ukazují skutečnou sbírku z místní databáze (`runtime/pokelandia.sqlite`). Před sdílením mimo tým zvaž, jestli to nevadí.
