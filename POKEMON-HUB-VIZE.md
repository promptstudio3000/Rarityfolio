# Pokémon hub · odložená vize

Stav k 22. listopadu 2026. Širší směr, ke kterému se vrátíme. Aktuálně se staví jen [sběratelská část](STRATEGIE-SBERATEL.md).

## Myšlenka

Spojovacím uzlem je **stránka druhu**. Jeden Pokémon propojí Pokédex, všechny své TCG karty s vlastnictvím a cenou v CZK, data z Pokémon GO, karty z TCG Pocket a soutěžní hraní. K tomu přibude sjednocený kalendář v SEČ a výměny s lidmi z okolí, česky. Dnes jsou tyto nástroje rozdělené mezi Collectr, Poke Genie, Leek Duck, Bulbapedii a Limitless.

## Sekce

| Sekce | Obsah |
|---|---|
| Domů | Dnešní eventy, pohyby sledovaných cen, pokrok sbírek, nové edice |
| Karty | Současná Pokelandia a sběratelská V2 |
| Pokédex | Druhy a formy, typová tabulka, evoluce, regiony, časová osa her, anime a filmy s vlastními českými texty, textové kvízy |
| GO | Kalendář eventů, checklisty shiny, lucky, shadow a living dex, raid countery, PvP rank z ručně zadaných IV. Bez čtení obrazovky a zásahů do hry |
| Hraní | Deck z vlastní sbírky s cenou chybějících karet, meta, rotace, sbírka TCG Pocket, týmy Champions, místní eventy |
| Komunita | Kalendář s iCal a push, český přehled novinek, profil napříč sekcemi, výměny napříč hrami, mapa obchodů a lig, rodinný režim |

Telefon: spodní lišta Domů, Karty, Pokédex, GO a Více. Počítač: přepínač sekcí v postranním panelu. Hledání, účet a oznámení jsou společné.

## Trh v číslech

- Collectr má přes 4 miliony uživatelů a osmimístné roční tržby (BetaKit, srpen 2025).
- Pokémon GO vydělal za rok 2025 přes miliardu USD. Poke Genie má asi 11,7 milionu instalací.
- TCG Pocket přesáhl v květnu 2026 200 milionů stažení. Měsíčně aktivních hráčů ale ubylo z 39 milionů (Q1 2025) na 21 milionů (Q2 2026). Tržby druhého roku jsou podle AppMagic o 68 % nižší než v prvním. Pokémon Champions má od roku 2026 přes 10 milionů stažení a je oficiální hrou VGC.
- Encyklopedie mají velký provoz: PokémonDB 42,7 milionu návštěv za říjen 2026, celé bulbagarden.net asi 31 milionů, Serebii 17–20 milionů měsíčně. Pokédex aplikace jsou malé.
- The Silph Road skončil v roce 2023 kvůli nákladům. Místní komunita GO od té doby nemá vlastní nástroj.

[Collectr – BetaKit](https://betakit.com/how-collectr-bootstrapped-a-trading-card-hobby-into-an-eight-figure-business/) · [Pokémon GO 10 let](https://www.pocketgamer.biz/pokemon-go-marks-10-years-with-800m-players-and-a-trillion-pokemon-caught/) · [TCG Pocket 2. výročí](https://www.pocketgamer.biz/pokmon-trading-card-game-pocket-celebrates-second-anniversary/) · [Výsledky DeNA za Q2 2026](https://www.wargamer.com/pokemon-tcg-pocket/q2-2026-results) · [Champions 10 mil.](https://www.nintendolife.com/news/2026/07/pokemon-champions-has-now-surpassed-10-million-downloads-worldwide) · [PokémonDB – Semrush](https://www.semrush.com/website/pokemondb.net/overview/) · [Konec Silph Road](https://pokemongohub.net/post/news/the-silph-road-announces-their-closure/)

## Data a licence

| Zdroj | Podmínky | Použití |
|---|---|---|
| PokeAPI | Kód BSD-3, cachovat nebo provozovat vlastní kopii | Druhy, typy, evoluce |
| Pokémon Showdown | MIT | Statistiky, útoky, formáty |
| PvPoke | MIT | PvP žebříčky GO |
| TCGdex | Data MIT | Karty včetně TCG Pocket |
| PokeMiners, pogoapi | „Educational use“, „All rights reserved“ | Nepřebírat, počítat z PvPoke a Showdown |
| Bulbapedia | CC BY-NC-SA, nekomerční | Jen odkazy, vlastní texty |
| Serebii, Leek Duck | Bez povolení k převzetí | Jen odkazy |
| Oficiální artwork a sprity | Práva TPC | Nepoužívat |

[PokeAPI](https://pokeapi.co/docs/v2) · [Showdown](https://github.com/smogon/pokemon-showdown) · [PvPoke](https://github.com/pvpoke/pvpoke) · [Bulbapedia – autorská práva](https://bulbapedia.bulbagarden.net/wiki/Copyrights) · [PokeMiners](https://github.com/PokeMiners/game_masters)

## Postup

1. Kostra hubu a entita druhu. Mapování karet na druh je připravené v `data/card-traits.json.gz`.
2. Pokédex s kartami daného Pokémona.
3. Kalendář a novinky.
4. Pokémon GO.
5. Hraní.
6. Komunita.
7. Brána monetizace a nativního vydání podle registru licencí.
