# Historie · výsledek H0 (kurace dat)

Stav k 22. listopadu 2026. Etapa H0 z [plánu](HISTORIE-plan.md) připravila ověřená data pro stránku Historie. Kód stránky zatím nevznikl. Podklady k jednotlivým faktům jsou v [rešerši](HISTORIE-podklady.md).

## 1. Co vzniklo

| Soubor | Obsah |
|---|---|
| `scripts/history-sources.mjs` | Stáhne zdroje jednou při sestavení, s limitem 1 požadavek za sekundu. Snímek TCGdex (MIT, 36 kB) ukládá do `data/history/sources/2026-11-22/`. Kontrolní zdroje, které se nešíří, ukládá do `runtime/history-sources/2026-11-22/`. Obě složky mají manifest s URL, časem a SHA-256. |
| `scripts/history-dates.mjs` | Porovná data vydání TCGdex s pokemon-tcg-data, Bulbapedií a od roku 2017 s Pokémon Press. Rozpozná zástupná data „1. den měsíce“ a vypíše tabulku sporů. |
| `scripts/history-jp.mjs` → `data/history-jp.json` | Japonské originály anglických edic. Výsledkem je 163 vazeb u 130 anglických edic: 88 přímých, 25 sloučených, 8 rozdělených a 42 částí. Vedle toho eviduje 7 čistě japonských edic. |
| `scripts/history-examples.mjs` | Výběr ukázkových karet z katalogu pro milníky. Přednost mají karty z první edice milníku. |
| `scripts/check-history.mjs` | Kontrola kurátorských dat proti snímku a katalogu. Kontroluje schéma, texty cs/en, zdroje, návaznost ér, pořadí v liniích, napojení katalogu a ukázky. Teď končí bez chyb. |
| `data/history-curated.json` | Kurátorská data (viz oddíl 2) |

Příkazy pro opakování:

```sh
node scripts/history-sources.mjs 2026-11-22
node scripts/history-dates.mjs 2026-11-22
node scripts/history-jp.mjs 2026-11-22
node scripts/check-history.mjs 2026-11-22
```

## 2. Obsah kurátorských dat

- **207 uzlů edic:**
  - 204 anglických vydání z TCGdex;
  - 2020 Energies a Pokémon TCG Classic z TCG Collector;
  - ohlášená Flowing Fists (6. 2. 2027, Pokémon Press).
- **Mimo osu:** `miscp` (souhrn promo karet s datem 1996-01-01) a `jumbo`.
- **Struktura:** 4 vydavatelé a 13 ér bez mezer od 20. 10. 1996 po současnost. Typy vydání: hlavní, speciální, podedice, promo, energie, POP, trenérské sady, McDonald's, balíčky a ostatní.
- **95 milníků:**

  | Dráha | Počet |
  |---|---|
  | Mechaniky | 33 |
  | Rarity | 19 |
  | Úpravy tisku | 4 |
  | Produkty | 27 |
  | Formáty | 5 |
  | Pravidla | 2 |
  | Vydavatelé | 5 |

  Každý milník má krátký vlastní text v češtině i angličtině a alespoň jeden zdroj.
- **Ukázkové karty z katalogu má 39 milníků,** od Dark Pokémon v Team Rocket po Mega Attack Rare v Ascended Heroes.
- **13 linií:** pravidloví Pokémoni, Mega Evolution, lesklí Pokémoni, dotisky a výročí, galerie, lesklé úpravy, Pokémoni trenérů, ACE SPEC, hratelné balíčky, sběratelská balení, prerelease, booster a vydavatelé s formáty. Uzly jsou seřazené chronologicky, což kontrola hlídá.
- **Katalog:** napojeno 206 z 206 katalogových edic. Katalog od 22. 11. 2026 pokrývá všechny anglické éry.

## 3. Data vydání

Ze 204 anglických vydání na ose má 25 jiné datum než TCGdex. Každé má zdroj a stav.

| Stav | Počet |
|---|---|
| Automaticky: zdroje se shodují | 145 |
| Automaticky: jeden zdroj | 25 |
| Automaticky: zástupné datum nahrazeno přesným z Bulbapedie | 9 |
| Automaticky: rozhodla většina | 3 |
| Ručně: ověřeno oficiálním zdrojem | 15 |
| Ručně: jeden zdroj | 3 |
| Ručně: přibližně (měsíc) | 2 |
| Ručně: stále sporné | 2 |

**Ověřeno oficiální tiskovou zprávou nebo stránkou:**

| Edice | Datum | Pozn. |
|---|---|---|
| EX Ruby & Sapphire | 18. 6. 2003 | Nintendo of America, 5. 6. 2003. API mají 1. 7. a starší Bulbapedie 18. 7. |
| Hidden Legends | 14. 6. 2004 | |
| FireRed & LeafGreen | 30. 8. 2004 | |
| Team Rocket Returns | 8. 11. 2004 | |
| EX Power Keepers | 14. 2. 2007 | Pokémon USA, 27. 11. 2006 |
| Mysterious Treasures | 22. 8. 2007 | |
| HeartGold SoulSilver | 10. 2. 2010 | |
| Black & White | 25. 4. 2011 | |
| Burning Shadows | 4. 8. 2017 | |
| Team Up | 1. 2. 2019 | TCGdex má 31. 1. |
| Detective Pikachu | 29. 3. 2019 | V Evropě 29. 3., v Severní Americe 5. 4. Aplikace míří na evropské sběratele. |
| Astral Radiance | 27. 5. 2022 | |
| Black Bolt / White Flare | 18. 7. 2025 | 17. 7. vyšly jen v Pokémon TCG Live. TCGdex i katalog mají 17. 7. |
| 30th Celebration | 16. 9. 2026 | V Japonsku ve stejný den |

**Zástupné datum nahrazeno přesným:** Bulbapedie a Serebii se shodují, oficiální zdroj se nenašel.

| Edice | Datum |
|---|---|
| Team Magma vs Team Aqua | 15. 3. 2004 |
| Deoxys | 14. 2. 2005 |
| Diamond & Pearl | 23. 5. 2007 |
| Secret Wonders | 7. 11. 2007 |
| Great Encounters | 13. 2. 2008 |
| Majestic Dawn | 21. 5. 2008 |
| Legends Awakened | 20. 8. 2008 |
| Stormfront | 5. 11. 2008 |
| McDonald's 2023 | 27. 7. 2023 |

**Další ruční rozhodnutí:**

- EX trenérské sady Latias a Latios: červen 2004 s přesností na měsíc.
- HGSS a BW Black Star Promos: přibližně únor 2010 a duben 2011.
- Mega Evolution Energy: 26. 9. 2025, ve stejný den jako edice.
- V-UNION: 24. 9. 2021 podle Bulbapedie a dobových zpráv.
- Flowing Fists: oficiálně ohlášena na sobotu 6. 2. 2027. Další anglické edice mají vycházet v sobotu.

**Stále sporné:**

| Edice | Hodnoty |
|---|---|
| EX Sandstorm | 18. 9. nebo 17. 9. 2003 |
| McDonald's 2017 | 3. 8. nebo 7. 11. 2017 |

Na ose budou se značkou ≈ a oběma hodnotami.

## 4. Opravy faktů z ověření

Druhé kolo ověření potvrdilo 11 tvrzení a 9 opravilo. Opravy jsou zapracované v datech i podkladech.

- **Zlaté secret rare** začaly v Boundaries Crossed (7. 11. 2012), ne v Legendary Treasures. Tam přišly celé zlaté Full Art karty.
- **ACE SPEC** začal 7. 11. 2012. Poslední nové karty vyšly v Plasma Blast (2013), celkem jich bylo 13. Návrat přišel s Temporal Forces (2024).
- **„Character Rare“** je jen japonský název rarity. V Cosmic Eclipse vyšly tyto karty jako secret rare, anglický název dostaly až jako Trainer Gallery.
- **Destined Rivals** Pokémony týmu Rocket nezavedla. Je jen první hlavní edicí postavenou na nich, karty Rocket's existují od Gym Heroes.
- **Blistry** prodávali už Wizards of the Coast s Base Setem, Jungle a Fossil.
- **Alternate art** začal u TAG TEAM GX v Team Up. Ojedinělým předchůdcem je Mewtwo-GX ze Shining Legends.
- **Nově doplněno:**
  - legalita speciálních edic od 6. 3. 2026 kvůli Ascended Heroes;
  - Build & Battle Stadium (2021);
  - Prize Pack Series Nine jako aktuální série;
  - VSTAR v Japonsku v Star Birth (14. 1. 2022).

## 5. Rozdíly mezi katalogem a Historií

Katalog přebírá data z TCGdex, takže u 22 edic má jiný den než ověřené datum v Historii. U dalších 4 se liší jen přesností. Patří sem:

- 14 edic éry EX a DP;
- Team Up;
- Black Bolt a White Flare;
- Mega Evolution Energy;
- tři McDonald's;
- Yellow A Alternate: katalog uvádí 19. 5. 2017, TCGdex 5. 2. 2014.

Kontrola `check-history.mjs` vypisuje celý seznam.

Plán požaduje, aby Edice a Historie ukazovaly stejné datum. Nejčistší cesta je, aby sestavení katalogu převzalo opravená data z `data/history-curated.json`. Katalog teď souběžně upravuje Codex, proto jsem do něj nezasahoval.

## 6. K rozhodnutí

1. **Loga historických edic: rozhodnuto 22. 11. 2026, „Loga jako v Edicích“.**
   - Historie použije soubory z `public/assets/sets/`. Lokální logo má 201 z 202 katalogových edic, chybí jen `miscp`, které na ose není.
   - Nic se nestahuje. Edice bez loga (`wp`, `sp`, ohlášená Flowing Fists) dostanou kód edice a barvu éry.
   - Původ log eviduje `data/set-art-sources.json` (69) a `data/set-logos.json` (136, z TCGdex a CardCorpus). Pokrytí je úplné.
2. **Promítnutí opravených dat do katalogu.** Viz oddíl 5. Kdo a kdy, aby se nepotkaly změny s Codexem.
3. **Region pro data vydání.** Detective Pikachu je jediná edice s rozdílným datem v Evropě a v Severní Americe. Navrhuji používat evropské datum a severoamerické uvést v detailu.

## 7. Další krok: H1

H1 sestaví `public/assets/history.json.gz` s odkazy na loga z Edic. Doplní testy dat do `npm test` a naváže na stávající skripty. Plán H1 je v oddílu 5.3 plánu.
