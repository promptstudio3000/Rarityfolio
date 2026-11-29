# Rarityfolio v App Store

Pracovní složka vlákna „Připravit aplikaci na App Store“. Celkový plán a rozhodnutí jsou v dokumentu
[Collector3000 · plán vydání v App Store](https://claude.ai/artifact/1UC136RdodaR2SSPtsB1KG). Tady jsou podklady,
které patří k repozitáři.

Název: **Rarityfolio**, v obchodě „Rarityfolio: Collector Scanner“. Doména `rarityfolio.promptstudio3000.com`.

| Soubor | Obsah | Stav |
|---|---|---|
| [plan-kodu.md](plan-kodu.md) | Technický návrh pro C (smazání účtu, souhlas s AI), D (nahlásit a blokovat), E (vypnutí escrow) | návrh, kód až po mergi přejmenování |
| [zasady-ochrany-soukromi.md](zasady-ochrany-soukromi.md) | Zásady ochrany osobních údajů (CZ) | koncept, doplnit provozovatele a kontakt |
| [podminky-pouziti.md](podminky-pouziti.md) | Podmínky použití vč. pravidel pro obsah uživatelů (pravidlo 1.2) | koncept |
| [licence-dat.md](licence-dat.md) | Licence zdrojů dat a obrázků, povinné atribuce | ověřeno 29. 11. 2026, část otevřená |
| [app-store-connect.md](app-store-connect.md) | Metadata, privacy labels, poznámky pro review, checklist odeslání | koncept |

## Pracovní vlákna

| # | Vlákno | Kde | Větev |
|---|---|---|---|
| A | Přejmenování na Rarityfolio | samostatné vlákno, jde první | `rename/rarityfolio` |
| B | Capacitor iOS obal | samostatné vlákno, běží na Macu s Xcode | `ios/capacitor` |
| C | Účet a soukromí | toto vlákno | `appstore/ucet-soukromi` |
| D | Nahlásit a blokovat | samostatné vlákno | `market/nahlaseni` |
| E | Vypnutí escrow | toto vlákno | `appstore/escrow-off` |
| F | Licence dat | toto vlákno (tento PR) | `appstore/priprava` |
| G | App Store Connect | toto vlákno, na konec | `appstore/priprava` |
