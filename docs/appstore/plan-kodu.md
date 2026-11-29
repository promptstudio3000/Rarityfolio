# Technický návrh: C, D, E

Kód podle tohoto návrhu vznikne až z `main` po mergi přejmenování (PRACE-VLAKNA.md). Názvy proměnných
počítají s novým prefixem `RARITYFOLIO_*`.

## E. Vypnutí escrow (pravidla 3.1.1 a 3.1.5)

Dnes: `server/v2/trade-escrow.mjs` nabízí režimy `direct`, `tracked`, `escrow_near`, `escrow_card`.
`server/v2/index.mjs:26` vždy načítá `../near-testnet.mjs`. `public/v2-trades.js` (řádky ~907–957, 1019+) ukazuje
volbu escrow a demo obchod s `@demo-trader` nastavuje rovnou `escrow_near`.

Návrh:

1. Přepínač `RARITYFOLIO_ESCROW` (výchozí `0`). Při `0`:
   - `PROTECTION_MODES` = `['direct', 'tracked']`. Server odmítne jiný režim chybou `protection_unavailable`.
   - `near-testnet.mjs` se nenačte (dynamický `import()` jen při `1`), routy `/api/v2/near/*` neexistují.
   - `GET /api/v2/features` (nebo stávající bootstrap) vrátí `escrow: false`.
2. Klient: volby `escrow_near` a `escrow_card` se nevykreslí. Demo obchod použije `tracked`. Texty
   „nekustodiální escrow“ v tipech a u `@demo-trader` se zkrátí na ochranu zásilky.
3. Rozpracované obchody v režimu escrow (jen sandbox) zůstanou čitelné, akce nad nimi vrátí `protection_unavailable`.
4. Testy: režim escrow je odmítnut při `0`; `tracked` funguje; při `1` se chování nemění.

Soubory: `server/v2/trade-escrow.mjs`, `server/v2/index.mjs`, `public/v2-trades.js` (jen bloky escrow).

## C. Účet a soukromí (pravidla 5.1.1(v), 5.1.2)

### C1. Smazání účtu

- `DELETE /api/account` s potvrzením heslem (`{ password }`) a hlavičkou proti CSRF jako ostatní zápisy.
- V jedné transakci smaže řádky uživatele ze všech tabulek s `user_id` nebo odkazem na `users`:
  `admins album_showcase albums copies copy_photos external_allocations external_items external_profiles goals
  grade_ai_inputs grade_ai_jobs grade_batches grade_photos grade_reports grade_videos grades holdings
  import_source_items jp_holdings jp_merged listings lot_shares notes opened_packs ops pack_meta pack_pulls
  portfolio_snapshots printing_requests profile_highlights push_log push_subscriptions sealed_items sessions
  source_album_cards stats_consent user_imports user_import_rows user_profiles user_regions watches wish_alerts
  wish_items` a nakonec `users`.
- Obchody (`trades`, `trade2`, `trade_protection`) a hodnocení (`trade_reviews`) druhé strany: místo smazání
  anonymizovat. Odkaz na uživatele se přepíše na systémový účet `deleted` (id rezervované v migraci 24), aby druhá
  strana neztratila historii. Komentáře, které smazaný uživatel napsal, se vymažou.
- Test, který po smazání projde `sqlite_master` a ověří, že žádná tabulka se sloupcem `user_id`, `sender`,
  `recipient`, `author` nebo `subject` neobsahuje id smazaného uživatele. Tak se nezapomene ani budoucí tabulka.
- UI: Profil → Nastavení → „Smazat účet“: vysvětlení, co se smaže, heslo, potvrzení. Po smazání odhlášení
  a návrat na úvod.
- Před smazáním nabídnout export (stávající export sbírky CSV).

### C2. Souhlas s AI zpracováním fotek

`server/scan-ai.mjs`, `server/v2/grade-ai.mjs` a `server/v2/import-ai.mjs` posílají obrázky nebo text na
`ollama.com` (`server/ollama.mjs`). Dnes bez souhlasu.

- Nová tabulka `ai_consent(user_id, granted, updated)` (migrace **24**, přidělená tomuto vláknu; ve stejné migraci i rezervovaný účet `deleted`).
- Před prvním AI skenem nebo AI gradingem sheet: co se posílá (fotka karty), komu (Ollama), že se fotka u
  poskytovatele neukládá déle, než je nutné (ověřit v podmínkách Ollama), a odkaz na zásady.
- Bez souhlasu: sken jen lokálním OCR a ruční hledání, AI grading skrytý.
- Server odmítne AI volání bez souhlasu (`ai_consent_required`), nejen klient.

### C3. Zásady a podmínky v aplikaci

- Statické stránky `/privacy` a `/terms` z `docs/appstore/*.md` (CZ/EN), dostupné bez přihlášení.
- Odkazy v registraci (souhlas s podmínkami je povinný checkbox), v Profilu a v patičce Menu.

## D. Nahlásit a blokovat (pravidlo 1.2)

Samostatné vlákno. Minimum, které review vyžaduje:

1. **Nahlásit** (migrace **23**) u veřejného profilu, nabídky, návrhu výměny a hodnocení: důvod (spam, podvod, nevhodný obsah,
   padělek, jiné) a volitelný text. Tabulka `reports(id, reporter, target_kind, target_id, reason, text, created,
   state)`.
2. **Blokovat** uživatele: `blocks(user_id, blocked_id)`. Blokovaný nevidí profil ani nabídky blokujícího, nemůže
   poslat návrh výměny. Platí oběma směry ve výpisech Marketu.
3. **Fronta hlášení** ve Správě (jen `admins`): skrýt obsah, zablokovat účet, zamítnout. Cíl vyřízení do 24 h.
4. **Souhlas s podmínkami** při registraci (nulová tolerance k nevhodnému obsahu) a kontakt na podporu.
5. Filtr: volné texty (bio, komentář hodnocení, poznámka u nabídky) projdou jednoduchým seznamem zakázaných
   slov a odkazů.
