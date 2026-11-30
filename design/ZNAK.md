# Znak Rarityfolia (public/rf-mark.js)

Jeden generovaný znak, který mění tvar i obsah podle aktivní sbírky. Návrh: https://claude.ai/artifact/GxSrGwj9x8gzyyiMyFtnur

| Vrstva | Nádoba | Uvnitř | Barva |
|---|---|---|---|
| Rarityfolio (přihlášení, výchozí) | kruh | prstenec, diamant | fialová |
| Pokémon | čtyřcípá jiskra | záblesky, diamant | holografický přechod |
| Magic a jiné fantasy TCG | lomený oblouk | dvojitý rám, astroláb, diamant | paleta Písek |
| Yu-Gi-Oh! | šestiúhelník | vnitřní šestiúhelníky, rozpůlený diamant | Indigo |
| One Piece | osmiúhelník s rukojetěmi (kormidlo) | paprsky, diamant jako střelka | Korál |
| Mince | dvanáctiúhelník zaoblený ke kruhu | gilošování, diamant | Zlato |
| Známky | čtverec | razítkové vlny, diamant | Pošta |
| Vlastní sbírka | zaoblený čtverec | ikona sbírky + 8 teček, vzor podle id sbírky | paleta sbírky |

Pravidla:
- Společný prvek: perforovaný okraj (jako známka) na všech tvarech. Pod 20 px bez perforace, 20–47 px méně a větších zoubků, od 48 px jemná perforace a plný motiv.
- Diamant je v každé vrstvě; u vlastních sbírek, kde je uprostřed ikona, je diamant v pravém horním poli mřížky.
- Barva: vrstvený gradient (4 zastávky z palety, druhý odstín v rohu, lesk, stín). Pokémon má navíc holografický pruh.
- Tvary jsou poloměr v každém úhlu (stejný počet vzorků), proto se přepínač při změně sbírky plynule přelije (bez animace při omezeném pohybu).
- Žádné logo ani symbol hry. Ikona aplikace (PNG v manifestu a iOS) se zatím nemění.
