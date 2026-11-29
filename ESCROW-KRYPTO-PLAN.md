# Bezpečné obchody přes krypto escrow

Návrh, jak v Pokelandii bezpečně prodávat a měnit fyzické karty s platbou ve stablecoinu a s úschovou (escrow), sporem a hodnocením tradera. Stav k 23. 11. 2026. **Jde jen o návrh. Do aplikace se zatím nic nepřidává.** Regulatorní body jsou shrnutí veřejných zdrojů, ne právní posudek. Před jakoukoli realizací je potřeba stanovisko advokátní kanceláře se zaměřením na MiCA a platební styk (fáze E0).

## Shrnutí

- **Rozhodnuto 23. 11. 2026: escrow ano, ale jen nekustodiálně.** Dřívější zásada „platby a úschova se nedělají vůbec“ ve [strategii](STRATEGIE-SBERATEL.md) a [monetizaci](MONETIZACE.md) se mění na „**Pokelandia peníze nikdy nedrží**“. Peníze leží v neměnitelném chytrém kontraktu a uživatel drží svůj klíč sám. Vlastní úschova fiat ani krypta se dál nedělá. Spuštění na mainnetu stále podmiňuje právní stanovisko (E0).
- **Vlastní úschovu nestavět.** Kdo drží kryptoaktiva za klienty, musí mít od 1. 7. 2026 licenci CASP podle MiCA. Přechodné období v ČR skončilo a ČNB už nařídila ukončení činnosti firmám bez licence. Kdo drží za klienty eura nebo koruny, potřebuje licenci platební instituce. Obojí je pro hobby projekt na sdíleném VPS nereálné.
- **Doporučená architektura:** stablecoin EURC (případně USDC) na síti Base. Peníze leží v auditovaném kontraktu bez admin klíče. Uvolnit je může kupující, nebo po uplynutí lhůty prodávající. Ve sporu rozhodne rozhodce, který peníze může poslat jen kupujícímu nebo prodávajícímu (případně rozdělit), nikam jinam. Uživatel má peněženku s passkey (Face ID), poplatek za síť platí aplikace.
- **„Chci hotovost.“** Výplata na účet jde přes licencovaného poskytovatele (Ramp Network a MoonPay mají licenci CASP pro celou EU). KYC dělá on, a jen při převodu na fiat. Čistá výměna P2P v aplikaci KYC nepotřebuje.
- **Jediný sběr osobních údajů na straně Pokelandie je daňový.** DAC7 ukládá platformě nahlásit prodejce, který má za rok aspoň 30 prodejů nebo víc než 2 000 €. To platí bez ohledu na to, jestli se platí kryptem nebo kartou.
- **Hodnocení se počítá jen ze skutečně dokončených obchodů.** Váží se hodnotou a počtem různých protistran. Reputaci z Redditu, eBay nebo Cardmarketu jde připojit jako zvláštní ověřený odznak, který se se skóre Pokelandie nesčítá.
- **MVP bez peněz (E1) dává smysl hned.** Sledování zásilky, video při balení a rozbalení, spor a připojení externí reputace pomůžou i dnešním výměnám, kde se doplatek jen zapisuje. Krypto escrow (E2–E3) až po právním stanovisku a změně názvu bez „Poké“.

---

## 1. Z čeho vycházíme v kódu

| Co existuje | Kde | Jak na tom escrow staví |
|---|---|---|
| Výměny více za více se stavy `proposed → accepted → completed` | `server/v2/trades.mjs`, tabulka `trade2` (`server/migrations.mjs`) | Escrow je jen nový **způsob vypořádání** přijaté výměny. Stavový automat zůstává, přibude podstav platby a zásilky. |
| Doplatek `cash_czk` se jen zapisuje | `trade2.cash_czk` | U escrow se doplatek skutečně zamkne v kontraktu (v EUR podle kurzu ČNB v okamžiku zamčení). |
| Rezervace karet po přijetí | `reserved()` v `server/v2/trades.mjs`, `available()` v `server/market.mjs` | Beze změny. Karta zůstává rezervovaná, dokud kontrakt neuvolní peníze nebo nevrátí platbu. |
| Přesun karet mezi sbírkami po potvrzení obou stran | `complete()` v `server/v2/trades.mjs` | U escrow ho spustí událost `Released` z kontraktu místo dvou kliknutí „předáno“. |
| Nabídky a poptávky | tabulka `listings`, `server/market.mjs` | Přibude požadovaná cena a příznak „přijímám escrow“. Prodej za peníze je výměna, kde jedna strana dává jen doplatek. |
| Hodnocení 1–5 po dokončení, varování | `trade_reviews`, `server/v2/trust.mjs` | Hodnocení jde psát jen k dokončenému obchodu (to už platí). Přibudou statistiky escrow, poměr sporů a externí odznaky. |
| Region, osobní předání, pošta | `user_regions` | Lokální trh (paralelní úkol: filtr podle státu, kraje a města) a osobní předání s uvolněním přes QR kód (kap. 3.4). |
| Ověření PSA certifikátu, grading | `server/v2/grading.mjs`, `grade-ai.mjs` | U odstupňovaných karet je certifikát součástí důkazu. Video z gradingu (paralelní úkol) jde použít i jako důkaz stavu před odesláním. |
| Web Push | `server/v2/webpush.mjs`, `notify.mjs` | Upozornění na lhůty: odeslat do, potvrdit převzetí do, odpovědět ve sporu do. |

Výměna karta za kartu bez peněz zůstává jako dnes. Escrow je volitelný.

---

## 2. Varianty a proč právě tahle

| Varianta | Kdo drží peníze | Licence | Verdikt |
|---|---|---|---|
| A. Vlastní úschova fiat (Pokelandia vybere a pošle dál) | Pokelandia | Platební instituce podle zákona o platebním styku (PSD2) | Ne. Licence, kapitál, AML. |
| B. Vlastní úschova krypta (custodial peněženka) | Pokelandia | CASP podle MiCA (úschova a převody za klienty), AML, travel rule | Ne. V ČR má licenci 11 subjektů z 251 žádostí. |
| C. Fiat escrow přes licencovaného partnera (Trustap, Mangopay, Stripe Connect s odloženou výplatou) | Partner | Má ji partner | **Ano, jako souběžná cesta pro lidi bez krypta.** Méně neznámých, ale poplatky karet a chargebacky. Podmínky pro karty ověřit. |
| D. Nekustodiální kontrakt se stablecoinem (tento návrh) | Kontrakt. Klíče mají uživatelé | Pravděpodobně žádná, pokud Pokelandia nemá nad penězi kontrolu (ověřit v E0) | **Ano, hlavní návrh.** Levné, rychlé, konečné platby, žádné chargebacky. |
| E. Bitcoin multisig 2 ze 3 (model Hodl Hodl, Bisq) | Multisig | Jako D | Ne. Kolísá cena, složitější UX, dražší poplatky. |

**Kde je hranice „kontroly“.** ESMA ke escrow s rozhodcem nic konkrétního nevydala. Komentáře k MiCA se shodují, že rozhoduje, kdo může peníze **sám přesunout nebo zmrazit**. Za znaky kontroly považují upgradovatelný kontrakt, spolupodpisový klíč firmy a obnovu účtu, při které podpora přesune peníze. Návrh proto drží tato pravidla:

1. Kontrakt je neměnný (bez proxy a bez admin klíče) a nikdo ho nemůže pozastavit.
2. Rozhodce může peníze poslat **jen** na dvě adresy zapsané při zamčení (kupující, prodávající), v poměru, který určí. Nikam jinam.
3. Když rozhodce nerozhodne včas, peníze se po lhůtě vrátí kupujícímu. Rozhodce tedy nemůže peníze „držet“.
4. Peněženku uživatele Pokelandia neobnovuje. Passkey a záloha patří uživateli.
5. Poplatek bere kontrakt při uvolnění podle pevné sazby. Pokelandia nikdy nevybírá peníze za uživatele.

I tak zůstává riziko, že orgán dohledu označí rozhodování sporů za „převod za klienta“. Proto E0 (právní stanovisko) a pilot s limity.

---

## 3. Průběh obchodu

### 3.1 Prodej za peníze (zásilkou)

```
nabídka ─► návrh (cena v CZK, přepočet na EUR) ─► přijetí ─► ZAMČENO (kupující zaplatí do kontraktu)
   ─► ODESLÁNO (prodávající zadá dopravce, číslo zásilky, video balení)
   ─► DORUČENO (stav ze sledování zásilky, jen informace v aplikaci)
   ─► PŘEVZATO (kupující potvrdí) ─► UVOLNĚNO ─► karty se přesunou mezi sbírkami, hodnocení
```

| Krok | Kdo | Co se stane | Lhůta (výchozí, k nastavení v E0) |
|---|---|---|---|
| Návrh a přijetí | obě strany | Jako dnes v `trade2`. Cena v CZK se při zamčení převede na EUR kurzem ČNB a dál se nemění. | Návrh platí 7 dní |
| Zamčení | kupující | Jedna transakce `fund` (podpis passkey, síťový poplatek hradí aplikace). Peníze jsou v kontraktu, ne u prodávajícího ani u Pokelandie. | Do 48 h od přijetí, jinak se výměna zruší |
| Odeslání | prodávající | `markShipped` s otiskem (hash) čísla zásilky a důkazů. Samotné video a fotky zůstávají na serveru Pokelandie, na řetězec jde jen otisk. | Do 5 dní od zamčení, jinak může kupující vzít peníze zpět sám |
| Převzetí | kupující | Rozbalí na kameru, potvrdí `release`. Peníze jdou prodávajícímu bez poplatku za síť. | Do 3 dní od doručení |
| Bez reakce kupujícího | prodávající | Po vypršení pevné lhůty (odesláno + 14 dní na přepravu + 3 dny na kontrolu) si prodávající vyzvedne peníze `claim`. Aplikace kupujícího předem upozorní. | 17 dní od odeslání |
| Prodloužení | obě strany | Obě podepíšou nový termín (např. zásilka uvízla na celnici). | Libovolně, vždy obě strany |
| Zrušení | obě strany, nebo kupující po lhůtě odeslání | Peníze se vrátí kupujícímu. Rezervace karet se uvolní. | Kdykoli před odesláním |

Kontrakt sledování zásilky nevidí. Kdyby stav „doručeno“ zapisoval server, měl by nad penězi vliv, a tomu se návrh vyhýbá. Proto lhůty běží od odeslání a stav zásilky slouží jen k upozornění a jako důkaz ve sporu. Dopravci pro ČR a SR: Zásilkovna (Packeta má API pro sledování), Česká pošta, PPL, DPD, Balíkovna. Nad 5 000 Kč (`HIGH_VALUE` v `trust.mjs`) aplikace vyžaduje pojištěnou zásilku nebo osobní předání.

### 3.2 Důkazy, které aplikace sama sbírá

- **Video balení.** Nahrává se přímo v aplikaci, ne z galerie. Na obraze je kód obchodu (např. `PK-7F3Q`) a čas. Musí být vidět karta z obou stran, vložení do toploaderu, zalepení a štítek s číslem zásilky. Skener při tom ověří, že jde o správnou kartu (stejný `printing_id`).
- **Video rozbalení.** Jeden nepřerušený záznam od neotevřeného balíku po kartu z obou stran. Při potížích je to hlavní důkaz kupujícího.
- **Odstupňované karty.** Číslo certifikátu se ověří přes PSA (už funguje v `grading.mjs`) před odesláním i po převzetí.
- **Fotky stavu** podle škály MT–PO. Navazují na kusy v `copies.mjs` a na video z gradingu.
- Videa se ukládají šifrovaně, smažou se 60 dní po uzavření obchodu (déle jen při sporu) a vidí je jen obě strany a rozhodce. Kvůli GDPR nic osobního nejde na blockchain.

### 3.3 Výměna karta za kartu se zálohou

Pro výměnu poštou s neznámým člověkem: obě strany zamknou **zálohu** ve výši hodnoty karty, kterou posílají (podle `refValue` a stavu). Když obě strany potvrdí převzetí, zálohy se vrátí. Když jedna kartu nepošle nebo pošle padělek, rozhodce přizná její zálohu druhé straně. Doplatek z `cash_czk` jde v téže transakci. Je to fáze E4, protože obě strany potřebují mít stablecoin.

### 3.4 Osobní předání (lokální trh)

Pokémon karty se často mění osobně na turnajích, srazech a v obchodech. Kupující zamkne peníze předem. Na místě si kartu prohlédne a naskenuje QR kód z telefonu prodávajícího, čímž podepíše `release`. Když se prodávající nedostaví, kupující si po domluveném termínu vezme peníze zpět. Kdo nechce řešit hotovost na místě, má jistotu, že protistrana opravdu přijde s penězi. Navazuje to na filtr trhu podle státu, kraje a města (paralelní úkol).

---

## 4. Spor

### 4.1 Průběh

```
otevření (důvod + důkazy)  ─►  odpověď protistrany (3 dny)  ─►  dohoda?  ─ ano ─► rozdělení podle dohody (podpis obou)
                                                                  │
                                                                  ne
                                                                  ▼
                                                rozhodce (do 7 dní) ─► rozdělení 0–100 % ─► případně odvolání (E4)
```

- **Kdy jde spor otevřít:** od zamčení do konce lhůty na převzetí. Po potvrzení převzetí ne, platby jsou konečné. Aplikace to řekne před potvrzením.
- **Důvody:** zásilka nedorazila, jiná karta, padělek, horší stav, než byl uveden, poškození při přepravě, nedostavení se k předání.
- **Vratka jako podmínka.** Když rozhodce přizná vrácení peněz za jinou kartu nebo padělek, rozhodnutí je dvoufázové: kupující pošle kartu zpět se sledováním do 5 dní a peníze se uvolní až po doručení zpět. Tak nevznikne „peníze i karta“.
- **Dohoda bez rozhodce.** Kterákoli strana navrhne rozdělení (např. 80 % prodávajícímu za horší stav). Když druhá strana podepíše, kontrakt to provede. Většina sporů by měla skončit takhle.
- **Poplatek za spor:** malá záloha (např. 2 € nebo 2 %, podle toho, co je víc), kterou ztratí strana, jež spor prohraje. Odrazuje od zbytečných sporů.
- **Když rozhodce nerozhodne do 30 dní**, peníze se vrátí kupujícímu (kap. 2, bod 3).

### 4.2 Kdo rozhoduje

| Fáze | Rozhodce | Poznámka |
|---|---|---|
| E3 pilot | Tým Pokelandie přes **Safe multisig 2 ze 3** (tři lidé, hardwarové klíče, žádný klíč na VPS) | Veřejná pravidla s příklady. Rozhodce nesmí být stranou obchodu. Každé rozhodnutí má krátké odůvodnění. |
| E4 | Odvolání ke **Kleros** (decentralizovaný soud, porotci losovaní ze stakerů) | Za odvolání se platí. Snižuje roli Pokelandie jako jediného rozhodce. |
| Volitelně | Ověření rozhodci z komunity (obchodníci, pořadatelé turnajů) s odměnou z poplatku za spor | Až bude dost sporů. Rozhodce si mohou strany vybrat při zamčení. |

Rozhodnutí se zapíše do reputace obou stran (kap. 5).

---

## 5. Reputace tradera

### 5.1 Skóre z Pokelandie

Dnes `trustOf()` sčítá dokončené výměny a průměr hvězd. Escrow přidá data, která nejde snadno zfalšovat.

- **Ověřené obchody** = dokončené výměny `trade2` + obchody uvolněné kontraktem. U escrow je hodnota prokázaná na řetězci.
- **Váha:** obchody se stejnou protistranou se počítají jen do určitého počtu (proti vymyšleným obchodům mezi vlastními účty). Malé obchody pod 5 € se do skóre nepočítají. Zobrazuje se pásmo objemu („obchody za 10 000–50 000 Kč“), ne přesná částka.
- **Spory:** počet, kolik prohrál, kolik skončilo dohodou. Prohraný spor kvůli padělku je silný signál.
- **Hvězdy** jako dnes, jen k dokončenému obchodu a jen jednou.
- **Nová varování** v `tradeWarnings`: vysoká hodnota bez escrow, partner s prohraným sporem, peněženka vytvořená před méně než 7 dny.
- **Limity podle reputace:** nový účet může mít otevřené maximálně 2 escrow obchody do 150 €. S rostoucím počtem ověřených obchodů se limity zvyšují.

### 5.2 Reputace z jiných komunit

Sběratelé už reputaci mají jinde. Připojení jen dokazuje, že účet patří tomu uživateli. Výsledek se zobrazí jako zvláštní odznak s datem ověření a nikdy se nesčítá se skóre Pokelandie.

| Komunita | Co je k vidění | Jak ověřit vlastnictví účtu | Priorita |
|---|---|---|---|
| **Reddit** r/pkmntcgtrades (a další trade subreddity) | Flair s počtem potvrzených obchodů, který zapisuje bot podle potvrzení v komentářích | OAuth Redditu (oprávnění `identity`), flair se přečte přes API. Pravidla flairu ověřit v aktuální wiki subredditu | **1** |
| **eBay** | Feedback score, procento pozitivních hodnocení | OAuth eBay. Zda Identity nebo Trading API vrací feedback, ověřit | **2** |
| **Cardmarket** | Počet prodejů, hodnocení prodejce na veřejném profilu | API nové aplikace nepřijímá. Uživatel vloží jednorázový kód do svého profilu nebo pošle zprávu na účet Pokelandie. Možnost ověřit | **2** |
| **Discord** | Trade-rep boti jednotlivých serverů | OAuth Discordu dokáže jen účet. Rep z botů jen ručně (snímek), označit jako neověřené | **3** |
| **Facebook skupiny**, Bazoš, Vinted | Bez API | Neověřovat. Nanejvýš odkaz, který uživatel sám vyplní | — |

Ověřování se obnovuje jednou za 90 dní. Uživatel může odznak kdykoli odpojit a data se smažou.

### 5.3 Přenositelná reputace (volitelně, E4)

Ke každému escrow obchodu jde vydat attestaci přes Ethereum Attestation Service na Base: „adresa X dokončila obchod v pásmu Y bez sporu“. Bez jména, bez karty, bez částky. Reputace tak přežije i Pokelandii a jiné aplikace ji můžou číst. Není to NFT ani token, ale protože je to na řetězci navždy, musí to být dobrovolné a ve výchozím stavu vypnuté.

---

## 6. Peníze dovnitř a ven

### 6.1 Měna a síť

| Volba | Doporučení | Proč |
|---|---|---|
| Stablecoin | **EURC** (Circle), druhý **USDC** | Oba vydává Circle jako licencovaná instituce elektronických peněz ve Francii, oba jsou podle MiCA v pořádku. Ceny v aplikaci jsou v CZK a EUR, takže EUR nemá kurzové riziko vůči Cardmarketu. **USDT ne** (v EU ho licencovaní CASP stáhli). Korunový stablecoin neexistuje: částka se převede kurzem ČNB při zamčení. |
| Síť | **Base** | Nativní USDC i EURC, poplatky v centech, podpora chytrých peněženek s passkey a placení poplatků za uživatele (paymaster, ERC-4337). Ověřit podporu EURC u zvolených ramp. |
| Alternativa | Gnosis nebo Arbitrum s **EURe** (Monerium) | EURe má IBAN napojený na peněženku a výplatu 1:1 přes SEPA. Pro „chci hotovost“ nejhladší cesta. Podporu sítí a licenci Monerium ověřit u vydavatele (zdroje se rozcházejí). |
| Bitcoin, vlastní token, NFT | Ne | Kolísání, strategie NFT vylučuje. |

### 6.2 Peněženka

- **Výchozí:** chytrá peněženka vytvořená v aplikaci s **passkey** (Face ID, otisk). Žádná seed fráze, žádné ETH na poplatky. Kandidáti: Coinbase Smart Wallet, Safe s passkey, Privy nebo Dynamic s nekustodiálním režimem. Rozhoduje, že klíč drží uživatel a poskytovatel ani Pokelandia ho neumí použít.
- **Pokročilí** připojí vlastní peněženku přes WalletConnect.
- Aplikace ukazuje zůstatek v CZK a nikdy nevypadá jako bankovní účet.

### 6.3 Nákup a výplata

| Krok | Jak | KYC |
|---|---|---|
| Kupující nemá stablecoin | Widget rampy přímo v kroku „Zaplatit“: karta, Apple Pay nebo SEPA → EURC do jeho peněženky → hned `fund` | Dělá ji ramp podle své politiky a částky |
| Prodávající chce hotovost | Tlačítko **Vybrat na účet**: EURC → SEPA na IBAN uživatele přes ramp | Ramp při prvním výběru (doklad, selfie) |
| Prodávající nechce hotovost | Nechá si EURC a použije ho na další nákup v Pokelandii | Žádná |
| Výměna P2P mezi peněženkami | Kontrakt | **Žádná.** Pokelandia není CASP, nic nevyměňuje ani neposílá za klienta |

Kandidáti na ramp: **Ramp Network** (licence CASP od irské centrální banky, v EU od ledna 2026) a **MoonPay** (licence CASP od nizozemské AFM). Transak licenci MiCA podle zdrojů zatím potvrzenou nemá. Poplatky za výplatu přes SEPA uvádějí agregátoři kolem 1 % s minimem kolem 4 €, ověřit v ceníku. Pokelandia za ramp nedostává provizi, dokud to právní stanovisko nepovolí (zprostředkování by mohlo být regulovanou činností).

Rampy jsou CASP, takže u převodu nad 1 000 € z nebo do vlastní peněženky musí ověřit, že ji uživatel ovládá (nařízení o převodech, travel rule). To je jejich povinnost, ale ovlivní to UX. Od 10. 7. 2027 platí nové nařízení AML (AMLR) s přísnějším přístupem k vlastním peněženkám. Před E3 ověřit, jak se dotkne ramp.

---

## 7. Kontrakt

Jeden neměnný kontrakt `PokelandiaEscrow` (Solidity, OpenZeppelin), jeden záznam na obchod.

```
struct Deal {
  address buyer; address seller; address token;   // EURC nebo USDC
  uint128 amount; uint16 feeBps;                    // poplatek pevně při zamčení
  uint40 shipBy; uint40 shippedAt; uint40 inspect;  // lhůty
  bytes32 evidence;                                 // otisk zásilky a důkazů
  State state;                                      // Funded, Shipped, Disputed, Released, Refunded, Split
}
fund(dealId, …)            kupující, přes permit (EIP-2612), bez samostatného approve
markShipped(id, hash)      prodávající
release(id)                kupující → prodávající minus poplatek
claim(id)                  prodávající po vypršení lhůty
refund(id)                 kupující, pokud nebylo odesláno do shipBy; nebo dohoda obou
extend(id, t, sigA, sigB)  obě strany
settle(id, bps, sigA, sigB)  dohodnuté rozdělení
dispute(id) + bond         kterákoli strana v lhůtě
resolve(id, bps)           jen rozhodce, jen buyer/seller; po 30 dnech refund kupujícímu
```

- Žádný `pause`, `upgrade`, `owner` ani `withdraw` pro Pokelandii. Adresa pro poplatky a adresa rozhodce se nastaví při nasazení a nejde je změnit. Novou verzi jde jen nasadit vedle staré.
- Audit od nezávislé firmy před mainnetem, veřejný kód, bug bounty. Riziko chyby kontraktu nese podle komentářů k MiCA ten, kdo kontrakt vybral a provozuje.
- Kontrola sankčních adres (např. bezplatný sankční oracle Chainalysis) v aplikaci před zamčením.

**Server Pokelandie** nepodepisuje nic s penězi. Nový modul `server/v2/escrow.mjs`:

- sestaví transakci pro peněženku uživatele;
- indexer (viem, veřejné RPC Base nebo vlastní uzel) sleduje události kontraktu a zapisuje je do databáze, při `Released` zavolá `complete()`;
- sleduje zásilky (Packeta API nebo agregátor typu 17track);
- posílá upozornění na lhůty přes Web Push;
- ukládá a šifruje důkazy.

Navržené tabulky (migrace až v E1 a E2):

```
escrow_deals(trade_id → trade2, chain, contract, deal_id, token, amount_minor, fx_czk_eur,
             buyer_addr, seller_addr, state, ship_by, shipped_at, deadline, tx_fund, tx_close)
escrow_events(chain, tx, log_index, deal_id, kind, data_json, block_time)   -- idempotentní indexer
shipments(trade_id, side, carrier, tracking, status, delivered_at, evidence_hash)
evidence(id, trade_id, author, kind[pack|unbox|photo|cert|chat], path, sha256, expires)
disputes(trade_id, opened_by, reason, state, proposal_bps, ruling_bps, ruling_note, return_tracking)
external_identities(user_id, provider, handle, stats_json, verified_at, expires)
wallets(user_id, address, kind[passkey|external], created)
```

`trade2.state` zůstane, přibude sloupec `settlement` (`none` | `escrow` | `partner`). Na webu se ke kartě výměny přidá časová osa: zamčeno, odesláno, doručeno, převzato.

---

## 8. Právo a regulace (EU, ČR)

| Oblast | Co platí | Dopad na návrh | Riziko |
|---|---|---|---|
| **MiCA, licence CASP** | Úschova, převody za klienty a směna jsou licencované služby. V ČR skončilo přechodné období 1. 7. 2026, pokuty přes 100 mil. Kč, ČNB už nařizuje ukončení činnosti. | Pokelandia nesmí držet klíče ani rozhodovat o penězích jinak než v mezích kap. 2. Směnu dělá jen licencovaný ramp. | **Střední.** Rozhodování sporů je šedá zóna. Bez právního stanoviska nespouštět. |
| **MiCA, stablecoiny (EMT)** | V EU jen EMT od autorizovaného vydavatele (USDC, EURC, EURe ano, USDT ne). | Jen EURC, USDC, případně EURe. | Nízké |
| **Zákon o platebním styku (PSD2)** | Přijímat a posílat peníze za jiné je platební služba. | Fiat nikdy neprochází přes Pokelandii. Fiat escrow jen přes partnera (varianta C). | Nízké, pokud se to dodrží |
| **AML (zákon 253/2008 Sb., AMLR od 7/2027), travel rule** | Povinnost se týká CASP a dalších povinných osob, ne poskytovatele softwaru. | Pravděpodobně se nás netýká, ale ověřit. Dobrovolně: limity, kontrola sankčních adres, žádné anonymní obchody vysokých částek. | Střední |
| **DAC7** | Platforma, která zprostředkuje prodej zboží za úplatu, nahlásí prodejce s ≥ 30 prodeji nebo > 2 000 € ročně. Musí sebrat jméno, adresu, daňové číslo a datum narození. Po dvou neúspěšných výzvách musí účet omezit. | Sběr údajů jen u prodejců nad limitem, v okamžiku, kdy se k limitu blíží. Je to jediná „KYC“ na straně Pokelandie. **Týká se i dnešních doplatků, pokud je bude Pokelandia skutečně zprostředkovávat.** | Střední, hlavně práce |
| **DSA** | Online tržiště musí ověřovat obchodníky (čl. 30). Mikro a malé podniky jsou z této části vyňaty. | Do růstu nad malý podnik stačí oznamovací mechanismus a podmínky. | Nízké |
| **Spotřebitelské právo** | Mezi dvěma soukromými osobami se neuplatní. U obchodníka prodávajícího spotřebiteli ano (odstoupení do 14 dnů). | Prodejce, který je podnikatel, se v profilu označí. Escrow mu lhůtu na odstoupení nezkracuje. | Střední |
| **Daně uživatelů** | Příjem z prodeje karet a krypta řeší uživatel. | Aplikace dá export obchodů pro daňové přiznání. Nic neradí. | Nízké |
| **GDPR** | Blockchain nejde smazat. | Na řetězec jen otisky a adresy, nikdy jméno, e-mail ani video. Attestace jen dobrovolně. | Nízké, pokud se dodrží |
| **Ochranná známka** | Vybírání poplatků z obchodu s Pokémon kartami zvyšuje viditelnost vůči TPC (viz [monetizace](MONETIZACE.md)). | Změna názvu bez „Poké“ je podmínka před prvním poplatkem. | Vysoké, pokud se přeskočí |

---

## 9. Poplatky

- Escrow: **1 %** z uvolněné částky, minimum 0,30 € (srovnání: Cardmarket kolem 5 % prodávajícímu, PayPal pro zboží a služby kolem 3–4 %, eBay výrazně víc).
- Síťové poplatky na Base hradí Pokelandia přes paymaster. Jsou v řádu centů a jsou v poplatku 1 % zahrnuty.
- Poplatek za spor platí strana, která spor prohraje.
- Ramp si účtuje vlastní poplatek. Aplikace ho ukáže předem.
- Výměna bez escrow zůstává zdarma.

---

## 10. Fáze

| Fáze | Obsah | Výstup | Podmínka |
|---|---|---|---|
| **E0. Právo** | Stanovisko advokátní kanceláře (MiCA, platební styk, AML, DAC7) ke kap. 2 a 8. Nový název. Obchodní podmínky a pravidla sporů. Poptávka u Ramp a MoonPay (podmínky pro platformu, podpora EURC na Base), srovnání s Trustap a Mangopay. | Dokument „ano, ne, za jakých podmínek“ | Splněno: nekustodiální escrow schválen 23. 11. 2026 |
| **E1. Bez peněz** | Sledování zásilky u výměn, video balení a rozbalení s kódem obchodu, spor u dnešních výměn (bez peněz, jen záznam a dopad na reputaci), připojení Redditu, nová varování v `trust.mjs`, požadovaná cena u nabídek. | Bezpečnější výměny hned, data pro rozhodování | Žádná. Dá se dělat ihned |
| **E2. Testnet** | Kontrakt na Base Sepolia, testy (Foundry), peněženka s passkey, indexer, časová osa obchodu, pozvaní testeři s testovacími penězi. Zapnuté jen přes `POKELANDIA_ESCROW=testnet`. | Ověřené UX a kontrakt | E0 bez zákazu |
| **E3. Pilot na mainnetu** | Audit, EURC a USDC, ramp pro nákup a výplatu, rozhodce jako Safe 2 ze 3, limity (do 300 € na obchod, 3 otevřené, nové účty podle kap. 5.1, jen ČR a SR), DAC7 sběr nad limitem. | Skutečné obchody, první spory | Audit, kladné stanovisko E0 |
| **E4. Rozšíření** | Výměna se zálohou, osobní předání s QR, odvolání ke Kleros, attestace, eBay a Cardmarket odznaky, limity podle reputace, celá EU. | Plný systém | Vyhodnocení pilotu |
| **Souběžně C** | Fiat escrow přes partnera pro lidi, kteří krypto nechtějí. | Druhá cesta | Výsledek E0 a nabídky partnerů |

E1 nezávisí na kryptu a pomůže i bez něj. Doporučuji začít jím a krypto rozhodnout až s právním stanoviskem v ruce.

---

## 11. Otevřená rozhodnutí

1. ~~Mění se zásada „platby a úschova se nedělají vůbec“?~~ **Rozhodnuto 23. 11. 2026:** ano, nekustodiálně (varianta D). Zbývá rozhodnout, jestli přidat i fiat partnera (C).
2. EURC na Base, nebo EURe s IBANem (Gnosis, Arbitrum)? Jednodušší výplata proti širší podpoře peněženek.
3. Kdo budou tři držitelé klíčů rozhodce v pilotu?
4. Kdo zadá a zaplatí právní stanovisko a audit kontraktu (odhad: stanovisko desítky tisíc Kč, audit malého kontraktu jednotky až nízké desítky tisíc €)?
5. Je escrow placená služba (1 %), nebo zdarma, aby se nevybíraly peníze z obchodu s Pokémon kartami před změnou názvu?
6. Lokální trh: jen ČR a SR, nebo od začátku EU?

---

## Zdroje

Ověřeno 23. 11. 2026. U poskytovatelů ověřit aktuální podmínky před E0.

- [ČNB: konec přechodného období MiCA k 1. 7. 2026](https://www.cnb.cz/cs/cnb-news/aktuality/Upozorneni-Ceske-narodni-banky-Konec-prechodneho-obdobi-podle-narizeni-MiCA-k1.7.2026/) · [Kurzy.cz: tři měsíce po konci přechodného období](https://zpravy.kurzy.cz/880104-mica-tri-mesice-po-konci-prechodneho-obdobi-pro-poskytovatele-sluzeb-s-kryptoaktivy-casp/) · [AK Schejbal: konec krypto služeb bez licence](https://akschejbal.cz/konec-krypto-sluzeb-bez-licence-od-leta-2026)
- Kontrola a úschova podle MiCA: [Lexology – Custody under MiCA: Who's really in control?](https://www.lexology.com/library/detail.aspx?g=65ec0c23-248c-456c-a364-1942a5a85c21) · [Manimama – kdy se dočasné držení stává úschovou](https://manimama.eu/when-temporary-holding-becomes-custody-mica-s-red-line-for-client-crypto-assets/) · [Coincub – rozsah oprávnění CASP](https://coincub.com/blog/mica-register-casp-permissions/)
- Stablecoiny: [Circle EEA](https://www.circle.com/circle-eea) · [CASP Tracker – seznam EMT podle MiCA](https://casptracker.eu/e-money-token-list-under-mica/) · [Scorechain – regulace stablecoinů v EU](https://www.scorechain.com/blog/eu-stablecoin-regulation-mica) · [mmerge – eurové stablecoiny 2026](https://www.mmerge.io/blog/best-euro-stablecoins)
- Rampy: [Ramp Network – autorizace MiCAR](https://rampnetwork.com/blog/ramp-swaps-micar-authorisation) · [Chainwire – Ramp jako CASP od ledna 2026](https://chainwire.org/2026/01/22/ramp-network-goes-live-as-eu-licensed-crypto-asset-service-provider/) · [MoonPay – MiCA](https://www.moonpay.com/newsroom/mica) · [Přehled ramp a poplatků 2026](https://stablecoininsider.org/stablecoin-on-off-ramps/)
- AML a travel rule: [AFM – nařízení o převodech](https://www.afm.nl/en/sector/themas/voorkomen-witwassen-terrorismefinanciering-naleving-sanctiewet/transfer-of-funds-regulation) · [EBA – pokyny k travel rule](https://www.eba.europa.eu/activities/single-rulebook/regulatory-activities/anti-money-laundering-and-countering-financing-terrorism/guidelines-information-requirements-relation-transfers-funds-and-certain-crypto-assets-transfers) · [Notabene – vlastní peněženky podle TFR](https://notabene.id/post/a-deep-dive-into-self-hosted-wallet-transaction-requirements-under-the-eu-tfr) · [Freshfields – balíček AML a krypto](https://www.freshfields.com/en/our-thinking/blogs/risk-and-compliance/the-european-aml-package-whats-in-it-for-the-crypto-industry-102j9mn)
- DAC7: [Belastingdienst – DAC7 pro prodejce](https://www.belastingdienst.nl/wps/wcm/connect/en/business/content/information-for-sellers-dac7) · [Vero.fi – prodej na platformě](https://vero.fi/en/individuals/tax-cards-and-tax-returns/income/earned-income/selling-goods-and-services-on-a-digital-platform/) · [Fonoa – přehled DAC7](https://www.fonoa.com/resources/blog/dac7overview)
- Fiat escrow: [Sharetribe – Trustap](https://www.sharetribe.com/academy/marketplace-payments/trustap-overview/)
- Reputace: [r/pkmntcgtrades – oznámení bota (2019)](https://redlib.belloworld.it/r/pkmntcgtrades/comments/brcpz0/psa_new_reference_bot_online_please_read) · [RegExrTech SwapBot](https://github.com/RegExrTech/SwapBot)
