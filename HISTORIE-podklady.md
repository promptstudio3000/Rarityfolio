# Historie · podklady z rešerše

Rešerše z 22. listopadu 2026 je výchozím materiálem pro stránku **Historie** ([plán](HISTORIE-plan.md)). Data jsou ve tvaru RRRR-MM-DD a týkají se anglického vydání, pokud není uvedeno JP. Položky se značkou **?** mají jen jeden zdroj nebo si zdroje odporují. Ověření z etapy H0 je zapracované níže a v [reportu H0](HISTORIE-H0.md). Platná data pro stránku jsou v `data/history-curated.json`.

Zkratky zdrojů: **BP** = `https://bulbapedia.bulbagarden.net/wiki/` + název stránky · **WL** = [Wikipedia, seznam edic](https://en.wikipedia.org/wiki/List_of_Pok%C3%A9mon_Trading_Card_Game_sets) · **WM** = [Wikipedia, Pokémon TCG](https://en.wikipedia.org/wiki/Pok%C3%A9mon_Trading_Card_Game) · **SE/SJ** = [Serebii EN](https://www.serebii.net/card/english.shtml) / [JP](https://www.serebii.net/card/japanese.shtml) · **CH** = [oficiální japonská kronika k 25. výročí](https://www.pokemon-card.com/ex/25th/chronicle/).

## 1. Existující přehledy

Žádný nalezený zdroj nespojuje edice, mechaniky, rarity a produkty do jedné interaktivní osy. Hotové přehledy pokrývají vždy jen část.

| Zdroj | Pokrytí | Licence / použití |
|---|---|---|
| [BP – seznam anglických edic](https://bulbapedia.bulbagarden.net/wiki/List_of_Pok%C3%A9mon_Trading_Card_Game_expansions), [japonských edic](https://bulbapedia.bulbagarden.net/wiki/List_of_Japanese_Pok%C3%A9mon_Trading_Card_Game_expansions), stránky mechanik a stránky „TCG Series merchandise“ po érách | Nejúplnější. Anglický seznam má 132 hlavních řádků od Base Set po ohlášenou ME7 Flowing Fists. Japonský seznam uvádí sloupec „English equivalent“ / „Part of“. Stránky merchandise po érách jsou nejlepší existující chronologie produktů. | CC BY-NC-SA 2.5 (nekomerční, share-alike). Na WebFetch vrací 403, funguje MediaWiki API `…/w/api.php?action=parse&page=<název>&prop=wikitext&format=json`. Používat jako ověření faktů s odkazem, tabulky nepřebírat. |
| WL a WM | Data anglických edic po generacích, poznámky k prvenstvím, část japonských dat, historie vydavatelů. Stav ze 7. 11. 2026 včetně Delta Reign. | CC BY-SA 4.0. Obsahuje chyby (viz oddíl 8). |
| [Bill's Archive – kalendář](https://billsarchive.com/calendar.html), [mapa JP→EN](https://billsarchive.com/jp-en-set-map), [článek o historii vydávání](https://billsarchive.com/articles/history-english-release-schedule.html) | Nejbližší interaktivní nástroj: kalendář EN/JP/CN edic s hledáním. Mapa přiřazuje 192 JP edic ke 131 EN edicím s označením Direct, Merged, Split nebo Partial. Mechaniky nepokrývá. | Bez licence, data se načítají skriptem. Jen pro kontrolu. |
| [Card Codex – historie ér](https://cardcodex.com/blog/a-short-history-of-each-pokemon-tcg-eras/) | 14 ér od Base po Mega Evolution s mechanikami a raritami, aktuální k roku 2026. | Bez licence. Jen pro orientaci. |
| SE / SJ | Ploché tabulky s logem, počtem karet a datem. EN seznam nemá Jungle, Fossil a Legendary Collection, JP seznam končí rokem 2001. | Copyright webu. |
| [pkmncards – sety](https://pkmncards.com/sets/) | Kódy edic (MEG, PFL, ASC, POR, CRI, PBL, 30C, DLR), bez dat. | © PkmnCards. |
| [codedyellow – reverse holo vzory](https://www.codedyellow.com/reverse-holo-patterns/), [ptcgarchive – pravidla prvního tahu](https://ptcgarchive.com/first-turn-rules-full/) | Úzká témata: vzory foilů, zlaté secret rare, pravidla prvního tahu do roku 2013. | Bez licence. |

## 2. Strojově čitelné zdroje edic

| Zdroj | Co obsahuje | Pokrytí | Licence a poznámky |
|---|---|---|---|
| **TCGdex** REST `https://api.tcgdex.net/v2/en/sets/{id}` a GraphQL `https://api.tcgdex.net/v2/graphql` | `releaseDate`, `serie`, `cardCount{total,official,normal,holo,reverse,firstEd}`, `abbreviation.official`, `tcgOnline`, `logo`, `symbol`. Výpis `/sets` neobsahuje datum. Dotaz GraphQL `{ sets { id name releaseDate serie{id name} cardCount{total official} } }` vrátí všechny edice jedním voláním. | 221 edic od base1 (1999-01-09) po me06 (2026-11-06). Po vyřazení 15 edic TCG Pocket (`tcgp`) zbývá 206. Z nich jsou 20 trenérské sady (`tk`), 12 McDonald's (`mc`) a 2 `misc`. Po jejich vyřazení zbývá 172. | MIT. Limity nejsou zdokumentované, web upozorňuje na náklady provozu, proto stahovat jen při sestavení. Zkratku má 191 z 206 edic, logo 146, symbol 163. `legal.standard` je chybně vždy `false`. 48 dat připadá na 1. den měsíce, v érách EX a DP jde o zástupné hodnoty. |
| TCGdex JP `/v2/ja/sets` | 204 japonských edic od PMCG1 (1996-10-20) po M6a 30th CELEBRATION (2026-09-16), jen japonské názvy. | Chybí éry DP a DPt (v repozitáři jsou v `data-asia/DP`). Vazba JP→EN chybí. | MIT |
| [pokemon-tcg-data `sets/en.json`](https://github.com/PokemonTCG/pokemon-tcg-data) | `series`, `printedTotal`, `total`, `ptcgoCode`, `releaseDate` ve tvaru „RRRR/MM/DD“. | 177 edic od base1 po me6. Poslední commit z 8. 11. 2026 přidal Delta Reign. ID se liší, například me1, me2pt5, me55, zsv10pt5. | Bez souboru LICENSE, proto ho nešířit a použít jen ke kontrole. **Pokémon TCG API bude vypnuto 1. 3. 2027.** |
| [Pokémon Press – kalendář TCG](https://press.pokemon.com/en/Items/Schedule/Pokemon-Trading-Card-Game?types=3) | Oficiální data asi 100 TCG produktů od Sun & Moon (2017-02-03), včetně ohlášené Flowing Fists (2027-02-06). Starší stránky vrací `/en/Items/_SchedulePage/…&page=2`. | 2017–2027 | Oficiální zdroj. Rozhoduje spory o data od roku 2017. |
| pokemon.com, databáze karet | Ochrana proti robotům (Incapsula) | – | Nepoužitelné |

**Vztahy.** Žádný strojový zdroj nevede reprinty ani první výskyt druhu. Vazbu JP→EN je třeba připravit ručně, asi 130 řádků podle sloupce „English equivalent“ v BP. Příklady: VMAX Rising je „Part of Rebel Clash“, Inferno X → Phantasmal Flames, MEGA Dream ex → Ascended Heroes, Storm Emeralda (2026-07-31) → Delta Reign. Původní edici u reprintů Classic Collection uvádí soupis BP. První výskyt Pokémona lze spočítat z `dexId` karet TCGdex.

**Napojení na katalog.** 65 ze 69 katalogových edic má stejné ID jako TCGdex. Ručně je třeba napojit `tcgc-set-11152` (2020 Energies) a `tcgc-set-11594/5/6` (Pokémon TCG Classic, 2023-11-17).

## 3. Éry, vydavatelé a série

- **Japonsko:** Media Factory od 1996, Expansion Pack **1996-10-20** (CH).
- **Wizards of the Coast (EN):** od Base Set **1999-01-09** po Skyridge **2003-05-12**.
- **Pokémon USA:** převzetí v červnu/červenci 2003 (WM uvádí oba měsíce). Wizards podali žalobu proti Nintendu 2003-10-01.
- **TPCi:** vznikla 2009-04-09 sloučením Pokémon USA a Pokémon UK. Její první edicí byla Platinum–Arceus.

| Éra / série | Anglický začátek | Japonský začátek | Pozn. |
|---|---|---|---|
| Base (Base Set, Jungle, Fossil, Base Set 2, Team Rocket) | 1999-01-09 | 1996-10-20 | Jungle 1999-06-16, Fossil 1999-10-10, Base Set 2 2000-02-24, Team Rocket 2000-04-24 |
| Gym | 2000-08-14 | 1998-10-24 | Gym Challenge 2000-10-16 |
| Neo | 2000-12-16 | 2000-02-04 | Discovery 2001-06, Revelation 2001-09-21, Destiny 2002-02-28 |
| Legendary Collection | 2002-05-24 | – | reprint ér Base až Team Rocket |
| e-Card | 2002-09-15 | 2001-12-01 | Aquapolis 2003-01-15, Skyridge 2003-05-12 |
| EX | 2003-06-18 | 2003-01-31 | tisková zpráva Nintendo of America. Starší BP uváděla 2003-07-18, API 2003-07-01. |
| Diamond & Pearl | 2007-05-23 | 2006-11-30 | API mají zástupné 2007-05-01 |
| Platinum | 2009-02-11 | – | |
| HeartGold SoulSilver | 2010-02-10 | 2009-10-09 | pokemon.com. Serebii uvádí chybně 02-11. |
| Call of Legends | 2011-02-09 | – | |
| Black & White | 2011-04-25 | 2010-12-17 | pokemon.com. WL uvádí 04-06 bez zdroje. |
| XY | 2014-02-05 | 2013-12-13 | Kalos Starter Set 2013-11-08 |
| Sun & Moon | 2017-02-03 | 2016-12-09 | |
| Sword & Shield | 2020-02-07 | 2019-12-06 | SWSH promo od 2019-11-15 |
| Scarlet & Violet | 2023-03-31 | 2023-01-20 | |
| Mega Evolution | 2025-09-26 | 2025-08-01 | MEE 2025-09-25 posouvá začátek série v TCGdex |

**Mega Evolution (EN):** Mega Evolution 2025-09-26 · Phantasmal Flames 2025-11-14 · Ascended Heroes 2026-01-30 · Perfect Order 2026-03-27 · Chaos Rising 2026-05-22 · Pitch Black 2026-07-17 · 30th Celebration 2026-09-16 · Delta Reign 2026-11-06 · ohlášeno Flowing Fists 2027-02-06 (Press, BP). Následující JP edice: Aura Seeker 2026-11-27 (SJ).

**Zpoždění EN za JP:** Base asi 27 měsíců, Neo asi 10 měsíců, EX a DP 5–6 měsíců, BW asi 4 měsíce, od XY 8–10 týdnů. Delta Reign vyšla asi 15 týdnů po Storm Emeralda. 30th Celebration vyšla jako první edice ve stejný den po celém světě, v Japonsku i v angličtině 2026-09-16.

## 4. Mechaniky a typy karet

| Datum EN | Milník | První EN edice | JP | Zdroj |
|---|---|---|---|---|
| 2000-04-24 | Dark Pokémon | Team Rocket | 1997-11-21 | WM |
| 2000-08-14 | Owner's Pokémon, karty Stadium | Gym Heroes | 1998-10-24 | WL |
| 2000-12-16 | Baby Pokémon, typy Darkness a Metal, Pokémon Tool | Neo Genesis | – | BP Neo_Genesis_(TCG) |
| 2001-09-21 | Shining Pokémon | Neo Revelation | 2000 | WL |
| 2002-09-15 | karty Supporter, e-Reader | Expedition | 2001-12-01 | WL |
| 2003-06-18 | Pokémon-ex (malé ex) | EX Ruby & Sapphire | 2003 | WL |
| 2004-11-08 | Pokémon ☆ (Gold Star) | EX Team Rocket Returns | – | WL |
| 2005-10-31 | δ Delta Species | EX Delta Species | 2005 | BP Δ_Delta_Species_(TCG) |
| 2007-05-23 | Pokémon LV.X | Diamond & Pearl | 2006 | WL |
| 2009-02-11 | SP Pokémon, Lost Zone | Platinum | 2008 | WL |
| 2010-02-10 | Pokémon Prime a LEGEND | HeartGold SoulSilver | 2009-10-09 | WL |
| 2011-04-25 | Abilities místo Poké-Power/Body, označení Item | Black & White | – | WM |
| 2012-02-08 | Pokémon-EX (velké EX) | Next Destinies | 2011-09 | WM |
| 2012-11-07 | ACE SPEC (Computer Search, Crystal Edge …), poslední nové v Plasma Blast 2013-08-14, celkem 13 | Boundaries Crossed | – | BP ACE_SPEC_(TCG) |
| 2014-02-05 | Mega Evolution (M-EX), typ Fairy | XY | 2013-12 | [Serebii XY](https://serebii.net/card/xy/) |
| 2015-11-04 | Pokémon BREAK | BREAKthrough | 2015-09-26 | WL |
| 2017-02-03 | Pokémon-GX | Sun & Moon | 2016-12 | WL |
| 2017-11-03 | Ultra Beasts | Crimson Invasion | 2017-09-15 | BP Ultra_Beast_(TCG) |
| 2018-02-02 | Prism Star ◇ | Ultra Prism | – | WM |
| 2019-02-01 | TAG TEAM GX | Team Up | – | WM |
| 2020-02-07 | Pokémon V a VMAX | Sword & Shield | 2019-11 | WL |
| 2021-09-24 | V-UNION | Special Collections | 2021-08-20 | [Bleeding Cool](https://bleedingcool.com/games/pokemon-tcg-reveals-english-language-v-union-collections), ICv2 uvádí 09-14 |
| 2022-02-25 | VSTAR | Brilliant Stars | – | WL |
| 2022-05-27 | Radiant Pokémon | Astral Radiance | – | WL |
| 2023-03-31 | ex s Tera, Pokémon Tool jako samostatná kategorie | Scarlet & Violet | – | WM |
| 2023-11-03 | Ancient a Future | Paradox Rift | – | BP Ancient_(TCG) |
| 2024-03-22 | návrat ACE SPEC | Temporal Forces | – | WL |
| 2025-03-28 | návrat Trainer's Pokémon (N, Iono, Lillie, Hop), poprvé od EX Team Magma vs Team Aqua | Journey Together | – | [pokemon.com](https://www.pokemon.com/us/pokemon-tcg/scarlet-violet-journey-together) |
| 2025-05-30 | první hlavní edice postavená na Pokémonech týmu Rocket. Karty Rocket's existují od Gym Heroes. | Destined Rivals | – | [pokemon.com](https://www.pokemon.com/us/pokemon-tcg/scarlet-violet-destined-rivals) |
| 2025-09-26 | Mega Evolution ex | Mega Evolution | 2025-08-01 | WL |
| 2026-11-06 | Legendary Stadiums: tři dvojice karet Stadium se společnou ilustrací | Delta Reign | – | [Pokémon Press](https://press.pokemon.com/en/releases/MEDIA-ALERT-New-Pokemon-Trading-Card-Game-Mega-EvolutionDelta-Reign-Ex) |

Crystal Pokémon (Aquapolis 2003-01-15) a Light Pokémon (Neo Destiny 2002-02-28) potvrdila BP.

## 5. Rarity a úpravy tisku

| Datum EN | Milník | První EN edice | Zdroj |
|---|---|---|---|
| 1999-01-09 | razítko 1st Edition, Shadowless (jen EN), holo rare | Base Set | BP 1st_Edition_(TCG) |
| 1999-06-16 | každá rare v holo i non-holo verzi | Jungle | WL |
| 2000-04-24 | první secret rare (Dark Raichu 83/82) | Team Rocket | WL |
| 2002-02-28 | poslední anglická edice s 1st Edition | Neo Destiny | BP Neo_Destiny_(TCG) |
| 2002-05-24 | první edice s reverse holo (vzor „fireworks“), předtím promo Entei | Legendary Collection | codedyellow |
| 2011-04-25 | Full Art (Reshiram, Zekrom), první Full Art Trainer N 2011-11-16 | Black & White | BP Full_Art_card_(TCG) |
| 2012-11-07 | zlaté secret rare (Golurk, Terrakion, Altaria, Rocky Helmet 150–153/149) | Boundaries Crossed | BP Boundaries_Crossed_(TCG) |
| 2013-11-06 | celé zlaté Full Art (Reshiram, Zekrom 114–115/113), Radiant Collection | Legendary Treasures | BP Legendary_Treasures_(TCG) |
| 2017-02-03 | Rainbow Rare | Sun & Moon | WL |
| 2019-02-01 | první alternate art u TAG TEAM GX (ojedinělý předchůdce Mewtwo-GX 78/73 ze Shining Legends), rozšíření od Battle Styles 2021-03-19 | Team Up | Bleeding Cool, Inven Global |
| 2019-08-23 | Shiny Vault | Hidden Fates | [pokemon.com](https://www.pokemon.com/uk/pokemon-news/shiny-pokemon-and-rare-secret-cards-from-pokemon-tcg-hidden-fates) |
| 2019-11-01 | Pokémoni s trenéry z japonské rarity Character Rare (JP Dream League 2019-08-02). V EN jako secret rare, vlastní název až Trainer Gallery. | Cosmic Eclipse | BP Cosmic_Eclipse_(TCG) |
| 2020-11-13 | Amazing Rare | Vivid Voltage | WL |
| 2022-02-25 | Trainer Gallery | Brilliant Stars | [pokemon.com](https://pokemon.com/uk/pokemon-news/a-peek-at-the-cards-of-the-pokemon-tcg-sword-shield-brilliant-stars-trainer-gallery) |
| 2023-01-20 | Galarian Gallery | Crown Zenith | katalog |
| 2023-03-31 | Double, Ultra, Illustration, Special Illustration a Hyper Rare, stříbrný rámeček místo žlutého, kód edice místo symbolu | Scarlet & Violet | [pokemon.com](https://www.pokemon.com/us/pokemon-news/pokemon-tcg-scarlet-and-violet-revamps-pokemon-tcg-card-aesthetic), [Nintendo Life](https://www.nintendolife.com/news/2022/12/random-pokemon-trading-cards-will-no-longer-feature-iconic-yellow-border) |
| 2024-01-26 | Shiny Rare a Shiny Ultra Rare | Paldean Fates | BP Shiny_rare_card_(TCG) |
| 2025-01-17 | reverse holo Poké Ball a Master Ball v EN (JP 151 už 2023-06-16, anglická 151 je neměla) | Prismatic Evolutions | codedyellow |
| 2025-07-18 | Black White Rare | Black Bolt / White Flare | [TCGplayer](https://seller.tcgplayer.com/blog/black-bolt-and-white-flare-quick-facts) |
| 2025-09-26 | Mega Hyper Rare | Mega Evolution | [Rare Candy](https://rarecandy.com/blog/rarities-pokemon-mega-evolution-era) |
| 2026-01-30 | Mega Attack Rare, dva vzory reverse holo na kartu včetně Energy Ball | Ascended Heroes | Rare Candy |
| 2026-09-16 | všechny karty holo, Pikachu Rare, RGB Rare, Futuristic Rare, Classic Collection se zlatým rámečkem | 30th Celebration | katalog, BP |

Katalog Pokelandie začíná rokem 2017. První výskyt rarity v katalogu proto může být později než historické prvenství. Secret Rare je v katalogu od sm1, historicky už od Team Rocket.

## 6. Produkty

| Datum EN | Typ produktu | První produkt | Vývoj | Zdroj (BP) |
|---|---|---|---|---|
| 1999-01-09 | booster 11 karet, box 36 balíčků | Base Set | 9 karet od Expedition 2002-09-15, 10 od DP 2007-05-23, Energy navíc od SM 2017, 3 foily od SV 2023-03-31, cena 3,99 → 4,49 USD se SV | Booster_pack_(TCG), [pokemon.com](https://www.pokemon.com/uk/pokemon-news/pokemon-tcg-scarlet-violet-brings-changes-to-the-pokemon-trading-card-game) |
| 1999-01-09 | 2-Player Starter Set | Base Set | CD-ROM varianta s Base Set 2 2000-02-24, Kalos Starter Set 2013-11-08 | Original_TCG_Series_merchandise |
| 1999-01-09 | Theme Deck (Blackout, Brushfire, Overgrowth, Zap!) | Base Set | poslední Vivid Voltage 2020-11-13, nahradily je V Battle Decks | Sword_&_Shield_TCG_Series_merchandise |
| 1999-08 | prerelease razítka | WotC ligy | prerelease s 6 balíčky od 2003, Prerelease Kit Fates Collide 2016-04-23, Build & Battle Box Forbidden Light 2018, Build & Battle Stadium Evolving Skies 2021-09-10 (v obchodech od 2021-08-27) až Paradox Rift | Prerelease_cards_(TCG), Build_&_Battle_Box_(TCG) |
| 2003-11 | Collector's Tin | EX série | sezónní plechovky od 2007, Mini Tin (Kanto Friends) 2019-03-01 | EX_TCG_Series_merchandise |
| 2004-06 | Trainer Kit | EX Latias & Latios | poslední SM Alolan Sandslash & Ninetales 2018-06-01 | EX_TCG_Series_merchandise |
| 2004-10-18 | soutěžní balíčky | EX Battle Stadium | Battle Arena 2014-10-22, Legendary Battle 2016-10-15, League Battle Decks 2020-05-22 | XY_TCG_Series_merchandise |
| 1999-01-09 | blistr | Base Set | Base Set, Jungle a Fossil i v kartonových blistrech, Team Rocket první bez nich. Blistr se 3 balíčky, promo a mincí od EX Unseen Forces 2005-11, DP 2007, BW clamshell 2011-04-25, XY 2014-02-05, Premium Checklane 2017-06. | Team_Rocket_(TCG), EX_TCG_Series_merchandise |
| 2008-05-12 | Collection / Premium Box | Darkrai Premium Box | Victini Box 2011-04-25 | Diamond_&_Pearl_TCG_Series_merchandise |
| 2013-02-06 | **Elite Trainer Box** | Plasma Storm | 7 → 8 balíčků od Plasma Blast, 9 + promo od SV, speciální edice 10 | Elite_Trainer_Box_(TCG) |
| 2014-11-24 | Premium Collection | Mega Metagross-EX | – | XY_TCG_Series_merchandise |
| 2016-09 | Super-Premium Collection | Mew & Mewtwo | předchůdce UPC | Sun_&_Moon_TCG_Series_merchandise |
| 2017-11-03 | Special Collection | Shining Legends – Zoroark-GX | – | Sun_&_Moon_TCG_Series_merchandise |
| 2019-11-22 | Ultra-Premium Collection | Hidden Fates UPC | Celebrations 2021-10-22, Charizard 2022-10-28, Mega Charizard X ex 2025 | Sun_&_Moon_TCG_Series_merchandise |
| 2020-06-21 | Battle Academy | Target, široce 2020-07-31 | 2022-03-25, 2024-06-21 | Sun_&_Moon_TCG_Series_merchandise |
| 2020-06-26 | Trainer's Toolkit | – | ročně 2021–2025 | Sword_&_Shield_TCG_Series_merchandise |
| 2021-02-05 | V Battle Deck | Venusaur vs Blastoise | ex Battle Decks 2023-05-05, Deluxe 2023-09-01, Mega Battle Decks 2025-10-24 | SV / ME merchandise |
| 2021-06-18 | Pokémon Center ETB | Chilling Reign | 10 → 11 balíčků od SV, razítkované promo | Elite_Trainer_Box_(TCG) |
| 2022-09-01 | Holiday Calendar, Trick or Trade | – | předchůdce Countdown Calendar 2008-10 (CA/EU) | Sword_&_Shield_TCG_Series_merchandise |
| 2022-09-09 | **Booster Bundle** (6 balíčků) | Lost Origin | ke každé edici od SV | Sword_&_Shield_TCG_Series_merchandise |
| 2022-11-09 | Prize Pack Series One | Play! akce | dvě série ročně, aktuální Series Nine od 2026-07-01 | Play!_Pokémon_Prize_Pack_Series_One_(TCG), [Play! Pokémon](https://play.pokemon.com/en-ca/rewards/gallery) |
| 2011-06-17 | McDonald's Collection | 12 karet, Severní Amerika | ročně | McDonald's_Collection_(TCG) |

Katalog produktů Pokelandie (225 položek, 2020–2026) dodá ke každé edici konkrétní vydaná balení a obrázky z `public/assets/origins`.

## 7. Pravidla a formáty

- **Modified**, předchůdce formátu Standard, od sezóny 2001–02. **Expanded** od sezóny 2014–15.
- **Regulační značky** se tisknou od Sword & Shield 2020, počínaje D. Legalita podle značky platí od 2021-09-10 (BP Standard_format_(TCG), Regulation_mark).
- **První tah:**
  - éra WotC: bez omezení;
  - 2004–06: hráč nelízal a nesměl zahrát Supporter;
  - 2007–10: lízal, ale nesměl zahrát Trainer (ptcgarchive);
  - 2011: omezení zrušena;
  - od 2013-11-08: hráč nesmí útočit ([Bulbanews](https://bulbanews.bulbagarden.net/wiki/Rules_changing_for_XY_card_game;_Professor_Sycamore_revealed));
  - od 2020-02-21: nesmí zahrát Supporter ([pokemon.com](https://www.pokemon.com/uk/sword-shield-banned-list-and-rule-changes-announcement/)).
- **Ascended Heroes:** ETB vyšel 2026-02-20, tři týdny po edici. Nové karty jsou proto legální až od 2026-03-06, dotisky od 2026-01-30 ([Professor Program](https://professorprogram.pokemon.com/news/11464646)). Podle tisku se speciální edice nově stávají legálními dva týdny po vydání ETB nebo Booster Bundle ([Kotaku](https://kotaku.com/pokemon-tcg-ascended-heroes-delay-booster-2000664086)).

## 8. Speciální edice a linie

**Speciální edice (EN):**

| Datum | Edice | Pozn. |
|---|---|---|
| 2001-07-31 | Southern Islands | |
| 2002-05-24 | Legendary Collection | |
| 2011-02-09 | Call of Legends | |
| 2012-10-05 | Dragon Vault | |
| 2013-11-06 | Legendary Treasures | |
| 2015-03-25 | Double Crisis | |
| 2016-02-22 | Generations | 20 let |
| 2016-11-02 | Evolutions | remake Base Set |
| 2017-10-06 | Shining Legends | |
| 2018-09-07 | Dragon Majesty | |
| 2019-03-29 | Detective Pikachu | Evropa, v Severní Americe 2019-04-05 |
| 2019-08-23 | Hidden Fates | |
| 2020-09-25 | Champion's Path | balíčky jen v produktech |
| 2021-02-19 | Shining Fates | |
| 2021-10-08 | Celebrations | 25 let, balíčky po 4 kartách, EN dříve než JP |
| 2022-07-01 | Pokémon GO | |
| 2023-01-20 | Crown Zenith | |
| 2023-09-22 | 151 | |
| 2023-11-17 | Pokémon TCG Classic | |
| 2024-01-26 | Paldean Fates | |
| 2025-01-17 | Prismatic Evolutions | |
| 2026-01-30 | Ascended Heroes | |
| 2026-09-16 | 30th Celebration | |

**Navržené linie, tedy co na co navazuje:**

1. **Pravidlové Pokémony:** ex 2003 → ☆ 2004 → LV.X 2007 → SP 2009 → LEGEND/Prime 2010 → EX 2012 → M-EX 2014 → BREAK 2015 → GX 2017 → TAG TEAM 2019 → V/VMAX 2020 → VSTAR 2022 → ex s Tera 2023 → Mega ex 2025.
2. **Mega Evolution:** M-EX (XY 2014) → návrat Mega ex (2025) → Mega Hyper Rare 2025 → Mega Attack Rare 2026.
3. **Shiny linie:** Shining Pokémon 2001 → Gold Star 2004 → Shining Legends 2017 → Hidden Fates 2019 → Shining Fates 2021 → Paldean Fates 2024.
4. **Dotisky a výročí:** Base Set 1999 → Base Set 2 2000 → Legendary Collection 2002 → Generations 2016 → Evolutions 2016 → Celebrations a Classic Collection 2021 → 151 2023 → Pokémon TCG Classic 2023 → 30th Celebration a Classic Collection 2026.
5. **Galerie:** Radiant Collection 2013 → alternate art 2019 → Pokémoni s trenéry v Cosmic Eclipse 2019 → Trainer Gallery 2022 → Galarian Gallery 2023 → Illustration Rare 2023.
6. **Lesklé úpravy:** holo 1999 → secret rare 2000 → reverse holo 2002 → Full Art 2011 → zlaté karty 2012 → Rainbow 2017 → Amazing Rare 2020 → alternate art 2021 → IR/SIR/Hyper 2023 → Poké Ball a Master Ball v EN 2025 → Black White Rare 2025 → Mega Hyper Rare 2025.
7. **Pokémoni trenérů:** Dark Pokémon 2000 → Owner's Pokémon 2000 → SP 2009 → návrat Trainer's Pokémon 2025 → edice týmu Rocket 2025.
8. **ACE SPEC:** Boundaries Crossed 2012 → Prism Star 2018 → návrat Temporal Forces 2024.
9. **Hratelné balíčky:** Theme Deck 1999 → Trainer Kit 2004 → Battle Arena 2014 → League Battle 2020 → Battle Academy 2020 → V Battle Deck 2021 → ex Battle Deck 2023 → Mega Battle Deck 2025.
10. **Sběratelská balení:** Collector's Tin 2003 → Premium Box 2008 → ETB 2013 → Premium Collection 2014 → Super-Premium 2016 → Special Collection 2017 → Mini Tin 2019 → UPC 2019 → Pokémon Center ETB 2021 → Booster Bundle 2022.
11. **Prerelease:** razítka 1999 → Prerelease Kit 2016 → Build & Battle Box 2018 → Build & Battle Stadium 2021.
12. **Booster:** 11 karet 1999 → 9 karet 2002 → 10 karet 2007 → Energy navíc 2017 → 3 foily a 4,49 USD 2023.
13. **Vydavatelé a formáty:** Media Factory 1996 → WotC 1999 → Pokémon USA 2003 → TPCi 2009. Modified 2001 → Standard a Expanded 2014 → regulační značky 2020 → legalita podle značky 2021.

## 9. Sporná data a jak je H0 rozhodla

| Edice | Hodnoty ve zdrojích | Výsledek H0 |
|---|---|---|
| EX Ruby & Sapphire | 2003-06-18 (WL, SE) · 2003-07-18 (starší BP) · 2003-07-01 (API) | 2003-06-18 podle tiskové zprávy Nintendo of America |
| EX Sandstorm | 2003-09-18 (BP, WL) · 2003-09-17 (SE a další) | sporné, oficiální datum chybí |
| EX Team Magma vs Team Aqua až Deoxys | API mají zástupné 1. dny měsíce | přesná data z BP a SE, u Hidden Legends, FireRed & LeafGreen a Team Rocket Returns i z archivu pokemon-tcg.com |
| EX Power Keepers | 2007-02-14 (BP) · 02-17 (TCGdex) · 02-02 (ptcg-data) | 2007-02-14 podle tiskové zprávy Pokémon USA |
| Diamond & Pearl až Stormfront | API mají zástupné 1. dny měsíce | přesná data z BP a SE, Mysterious Treasures i z tiskové zprávy |
| HeartGold SoulSilver | 2010-02-10 / 02-11 | 2010-02-10 podle pokemon.com |
| Black & White | 2011-04-25 (SE, BP) · 2011-04-06 (WL) | 2011-04-25 podle pokemon.com |
| Team Up | 2019-01-31 (TCGdex) · 02-01 (ostatní, Press) | 2019-02-01 |
| Detective Pikachu | 2019-03-29 (TCGdex, BP) · 04-05 (ptcg-data, Press) | Evropa 2019-03-29, Severní Amerika 2019-04-05. Na ose evropské datum. |
| Burning Shadows | 2017-08-05 (ptcg-data) · 08-04 (ostatní) | 2017-08-04 podle Press |
| Black Bolt / White Flare | 2025-07-17 (TCGdex a **katalog Pokelandie**) · 07-18 (ostatní) | 2025-07-18. 17. 7. vyšla jen digitální verze. Opravu promítnout do katalogu. |
| Astral Radiance | 2022-05-27 (WL, katalog) · 05-28 (SE) | 2022-05-27 podle Press |
| V-UNION | 2021-09-24 · 2021-09-14 | 2021-09-24 podle BP a dobových zpráv, oficiální datum chybí |
| 30th Celebration JP | 2026-09-16 · 2026-09-18 (SJ) | 2026-09-16 podle oficiální japonské stránky |
| McDonald's 2017 | 2017-08-03 (TCGdex) · 2017-11-07 (ptcg-data) | sporné |

**Opravy předpokladů ze zadání rešerše:** první ETB je z roku 2013 (Plasma Storm), ne z éry DP. První Booster Bundle je z roku 2022 (Lost Origin). ACE SPEC začal s Boundaries Crossed, ne s Plasma Storm. Full Art začal už v Black & White 2011. Anglická 151 neměla Poké Ball ani Master Ball vzory. WL si odporuje v tom, kde debutovalo velké EX, správně je Next Destinies 2012.

**Opravy z ověření v H0:** zlaté secret rare začaly v Boundaries Crossed 2012, ne v Legendary Treasures. „Character Rare“ je jen japonský název rarity. Destined Rivals nezavedla Pokémony týmu Rocket, jen na nich jako první postavila celou edici. Blistry prodávali už Wizards of the Coast s Base Setem.

## 10. Licence a texty

- Fakta a data nejsou chráněná. Texty na stránce budou vlastní, krátké, česky a anglicky, s odkazem na zdroj.
- Tabulky z BP (CC BY-NC-SA) ani Wikipedie (CC BY-SA) se nepřebírají. Share-alike by se mohl vztahovat na odvozenou tabulku.
- Metadata TCGdex jsou pod MIT, licence je už v `data/TCGdex-LICENSE.txt`. Loga a grafika patří držitelům práv. U každého souboru se eviduje původ, stejně jako v `data/set-art-sources.json`.
- pokemon-tcg-data a Bill's Archive slouží jen ke kontrole a nešíří se.
