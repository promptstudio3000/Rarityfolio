# Testovací exporty jiných služeb

Každá složka má `export.csv` se **skutečnou hlavičkou** exportu dané služby a **vymyšlenými řádky**. Skutečná data sběratelů sem nepatří. Očekávané výsledky jsou v `tests/import-sources.test.mjs`. Ověřeno 22. 11. 2026, podrobnosti v `MIGRACE-PLAN.md`, kap. 1.

| Složka | Odkud je hlavička | Poznámka |
| --- | --- | --- |
| `collectr` | exporty Collectr Pro z roku 2026 ve veřejných repozitářích (`ojandali93/truepoint-server`, `BreadMakesYouFull/pokegridview`) | 16 sloupců, název sloupce tržní ceny obsahuje datum exportu |
| `tcgplayer` | `pmerrild/ptcg_collection` (TCGplayerCardList.csv), nápověda TCGplayer „CSV Output Settings“ | sloupce jdou v aplikaci vypínat, Product ID je sdílené pro Normal i Reverse |
| `tcgcollector` | `shiftregister-vg/card-craft` (docs/tcgcollector-export-example.csv) | konce řádků CRLF, shodné řádky se opakují |
| `pricecharting` | shodně ve čtyřech repozitářích, např. `lootlabs412/loot-labs` | jméno, varianta a číslo v `product-name`, ceny v centech |
| `cardmarket` | export skladu z `YoannBuzenet/mbi_selling` (ukázka z MTG) | jazyk jako číslo; u Pokémonů ověřit na skutečném exportu |
| `dragonshield` | `KarmaKamikaze/DragonShield-to-Moxfield` (ukázka z MTG) | první řádek `sep=,`; pokémonové sloupce ověřit |

Hlavičky Dex, CollX a Ludex se do 22. 11. 2026 nepodařilo dohledat celé. Pro ně zatím testovací soubor není.
