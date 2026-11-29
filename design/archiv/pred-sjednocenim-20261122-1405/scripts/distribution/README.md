# Původ distribučních tisků

Převod z 21. listopadu 2026 spojuje anglické katalogové karty TCGdex s údaji o konkrétních produktech na TCGplayer. Každý z 940 doplněných tisků má číslo produktu a odkaz na jeho detail. Doplnění zahrnuje 85 tisků Trick or Trade, 2 Holiday Calendar, 168 Battle Academy a 685 Prize Pack. Dalších 69 položek převod rozpoznal v dřívějším katalogu. Ve 270 případech ponechal položku k ručnímu ověření. Tyto počty se vztahují k uvedeným zdrojům a datu.

## Ověření této verze bez připojení

Vyžaduje Python 3. Spuštění v tomto adresáři vytvoří tři výsledné soubory JSON a zprávu se statistikami a původními otisky zdrojů.

```sh
python3 -B reproduce.py replay output --check
```

Kontrola porovnává otisky SHA-256 vstupů i tří výstupních souborů s původním sestavením. Soubor `inputs.json.gz` obsahuje jen pole použitá ke spojení dat. V souboru `reference-prints.json.gz` jsou existující tisky porovnávaných distribučních variant před tímto doplněním. Před novým importem lze volbou `--reference` zadat aktuální referenční katalog se seznamem `printings`. Aktualizovaná data vyžadují nové posouzení rozdílů.

## Nové načtení zdrojových údajů

Krok načtení TCGdex používá Node.js 24 a jeho vestavěný parser Acorn. Z repozitáře přečte pouze literály, ve kterých jsou deklarovány edice a karty. Revize použitá pro tuto verzi je v souboru `lock.json`. Datový adresář lze získat z [repozitáře TCGdex](https://github.com/tcgdex/cards-database/tree/36e2f1af67b2b37d1bbf3d6eb8211e223caaf352/data). Původní otisk archivu odpovídá tehdejšímu výstupu pro větev master. Archiv stažený podle revize může mít jiné jméno kořenové složky a jiný binární otisk.

```sh
node --expose-internals read-source.cjs /cesta/cards-database/data raw.json
python3 -B reproduce.py download feeds
python3 -B reproduce.py prepare raw.json feeds new-inputs.json.gz
python3 -B reproduce.py replay new-output --snapshot new-inputs.json.gz
```

Přehled produktů a dostupných povrchových úprav pochází z [TCGCSV](https://tcgcsv.com/). Pro každou níže uvedenou skupinu se používá `https://tcgcsv.com/tcgplayer/3/<skupina>/products` a `https://tcgcsv.com/tcgplayer/3/<skupina>/prices`. Pro identitu tisku přebírá převod z druhého seznamu pouze typ nabízeného provedení. Přesná cena se tímto postupem neurčuje.

| Distribuce | Skupiny TCGCSV |
| --- | --- |
| Trick or Trade | 3179 (2022), 23266 (2023), 23561 (2024) |
| Holiday Calendar | 2374 a 2545, jen produkty s výslovným označením Holiday Calendar |
| Battle Academy | 3051 (2022), 23520 (2024) |
| Prize Pack | 22880 |

## Jak rozhodnout o shodě

Převod vyhledá jedinou anglickou kartu se shodným jménem, číslem a jmenovatelem edice. Přímé ID produktu v anglickém záznamu TCGdex může jednoznačně určit příslušnou kartu i při chybějícím jmenovateli. Konflikty mezi oběma vazbami nebo mezi číslem v názvu a v polích produktu ponechá k ověření. Rok, označení daného produktu, odlišující razítko a doložený povrch patří do identity tisku. Například Sizzlipede 46/264 z Fusion Strike má v Battle Academy 2022 několik různých čísel razítka. Tam, kde podklady neurčují číslo konkrétní série Prize Pack, zůstává tento údaj otevřený.

Soubor `distribution-review.json` zaznamenává neurčené nebo nejednoznačné vazby, nerozlišený povrch, kolize či překryv s dosud nepřiřazeným distribučním tiskem. Obsahuje původní číslo a název i přímý odkaz na produkt. `distribution-covered.json` uchovává případy již zahrnuté jiným zdrojem.
