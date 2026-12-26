# App Store Connect – podklady

> KONCEPT. Čísla pravidel podle App Store Review Guidelines, před odesláním ověřit u zdroje.

## Základ

- Název: **Rarityfolio** (max. 30 znaků). Podtitul: **Collector Scanner** (max. 30 znaků).
- Bundle ID: `com.promptstudio3000.rarityfolio` [potvrdit]
- Kategorie: Lifestyle (hlavní), Reference (vedlejší) [nebo Utilities]
- Cena: zdarma, bez In-App Purchase ve v1
- Jazyky: čeština, angličtina
- Podpora (Support URL): `https://rarityfolio.com/support`
- Zásady (Privacy Policy URL): `https://rarityfolio.com/privacy`
- Věkové hodnocení: odpovědět „ne“ u všeho kromě „Uživatelský obsah / neomezená komunikace“
  (nabídky a hodnocení). Očekávaný výsledek 12+ [ověřit v dotazníku].
- Export compliance: jen standardní HTTPS → `ITSAppUsesNonExemptEncryption = NO`.

## Popis (CZ, koncept)

> Rarityfolio je tvoje sbírka v kapse. Naskenuj kartu fotoaparátem a aplikace ji pozná, přiřadí edici a ukáže
> aktuální cenu. Sleduj hodnotu sbírky v čase, plánuj bindery, hlídej ceny karet na wishlistu a měň se sběrateli
> z okolí.
>
> • Skener karet s rozpoznáním edice a čísla
> • Ceny z velkých evropských i amerických tržišť, denně aktualizované
> • Alba, binder, cíle a chybějící karty
> • Wishlist s upozorněním na pokles ceny
> • Výměny se sběrateli z okolí s ochranou zásilky
> • Import z jiných aplikací a export do CSV
>
> Rarityfolio je neoficiální aplikace a nemá vazbu na vydavatele karetních her. Ochranné známky a obrázky patří
> jejich vlastníkům.

Klíčová slova (100 znaků, bez cizích značek): `sbírka,karty,skener,tcg,sběratel,ceny,binder,výměna,wishlist,mince`
[Pozor: názvy cizích značek v klíčových slovech porušují pravidlo 2.3.7.]

## Screenshoty

Velikosti 6,9" (1320 × 2868) a 6,5" (1284 × 2778). **Bez oficiálních ilustrací karet**: použít demo sbírku
s rozmazanými nebo vlastními obrázky, případně jen rozhraní a čísla. Žádné logo Pokémon, MTG ani Yu-Gi-Oh!.

## App Privacy (nutrition labels)

Sbírané údaje, všechny **propojené s uživatelem**, **nepoužité ke sledování**:

| Kategorie Apple | Co | Účel |
|---|---|---|
| Contact Info → Name | přezdívka | App Functionality |
| User Content → Photos or Videos | fotky karet, videa pro grading | App Functionality |
| User Content → Other User Content | nabídky, hodnocení, bio | App Functionality |
| Identifiers → User ID | id účtu | App Functionality |
| Location → Coarse Location | ručně zadaný region | App Functionality |
| Usage Data → Product Interaction | jen pokud zavedeme analytiku | [zatím ne] |
| Diagnostics | logy serveru | App Functionality |

[Ověřit, zda region zadaný textem Apple považuje za Coarse Location. Bezpečnější je ho uvést.]

Přesná poloha (Precise Location) se **nesbírá**: „V muzeu“ ji čte jen v zařízení a nic z ní neodchází
na server (Apple za sběr počítá jen údaje odeslané ze zařízení). Aplikace kvůli tomu žádá oprávnění
k poloze při používání (`NSLocationWhenInUseUsageDescription`).

## Poznámky pro review (Review Notes)

```
Demo account: reviewer / [heslo]   (předvyplněná sbírka, 2 nabídky a 1 rozpracovaná výměna s @demo-trader)

- Scanner: point the camera at any trading card; a sample card image is available in Menu > Help > Sample card.
- Account deletion: Profile > Settings > Delete account.
- User-generated content: every public profile, offer and review has Report and Block actions (… menu).
  Reports are reviewed within 24 hours in the admin queue. Users accept the Terms (zero tolerance) at sign-up.
- Trades happen directly between users for physical cards. The app takes no payment and holds no funds.
- Location: asked only when the user taps "At a museum" in a collection of art they have seen. It is used on the
  device to list the museums nearby and is never sent to our server.
- Card images and names belong to their publishers; the app is unofficial, free and states this in About.
```

## Checklist před odesláním

- [ ] Apple Developer Program na firmu Promptstudio3000 s.r.o. (plánováno od ledna 2027; po založení firmy získat D-U-N-S číslo, vyřízení trvá až 2 týdny)
- [ ] Bundle ID a certifikáty (vlákno B)
- [ ] Produkční server na HTTPS `rarityfolio.com`
- [ ] Stránky `/privacy`, `/terms`, `/support` online
- [ ] Smazání účtu, nahlášení a blokování, souhlas s AI, vypnutý escrow (C, D, E)
- [ ] Texty oprávnění v `Info.plist` CZ/EN: kamera, fotky, notifikace (B)
- [ ] Ikona 1024 × 1024 bez průhlednosti a bez motivů cizích značek
- [ ] Demo účet pro review na produkci
- [ ] TestFlight interně, pak externí beta
- [ ] Licence: Cardmarket a TCGdex dočteny (licence-dat.md)
