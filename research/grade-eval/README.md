# Srovnání modelů pro AI grading (G7)

`grade-eval.mjs` pošle modelu stejné vstupy jako aplikace a vypíše nálezy a skóre pro každou fotku:
- kontaktní list 8 rohů a 8 hran z narovnané karty,
- narovnaný líc.

Fotky zůstávají v počítači, modelu odcházejí jen výřezy. Převod JPEG ↔ BMP dělá `sips`, takže skript běží na macOS.

```bash
set -a; . ~/.config/pokelandia/ollama.env; set +a
node research/grade-eval/grade-eval.mjs --dir runtime/scan-testset/photos --model kimi-k3 --limit 10 --out /tmp/eval.json
```

**Označená sada (`--labels labels.json`).** Skript pak spočítá dvě věci:
- přesnost a úplnost nalezených míst s vadou,
- u karet se známou skutečnou známkou, jak často sedí nejpravděpodobnější PSA známka, a Brierovo skóre šance na 10.

```json
{
  "mewtwo-base1-10.jpg": { "corners": ["F3"], "edges": ["FT", "FB", "FL"], "surface": true, "psa": 5 },
  "poliwrath-base1-13.jpg": { "corners_px": [[140, 65], [1170, 78], [1172, 1505], [142, 1500]] }
}
```

- `corners`: místa s viditelnou vadou podle člověka (F1–F4 líc a B1–B4 rub, vždy ve směru hodinových ručiček od levého horního rohu).
- `edges`: hrany s viditelnou vadou (FT, FR, FB, FL a BT, BR, BB, BL).
- `psa`: skutečná známka.
- `corners_px`: ruční rohy pro fotky, kde automatika kartu nenajde.

## Měření 22. 11. 2026 (kimi-k3, 25 fotek z inzerátů bez štítků)

- Automatika najde obrys u 12 fotek, ostatní by potřebovaly ruční rohy. Tyto fotky nejsou podle postupu, karty jsou v ruce nebo v obalu.
- Doba odpovědi modelu na kartu je 4–39 s, oba dotazy běží souběžně.
- **Opotřebený Mewtwo (Base Set):** model našel roh, tři hrany, škrábanec na holo a vadu tisku. Skóre 6,5.
- **Čistě vypadající karty:** bez nálezů nebo s jedním drobným.
- **Rozmazaná fotka (Giratina, 9 px/mm):** model všechna místa označil jako rozmazaná. Odhad pak počítá s nejistotou a nehlásí je jako čistá.
- **Odštípnutý bílý roh na modrém rubu** (syntetický test v prohlížeči): model ho přehlédl, zachytilo ho měření bělení z pixelů. Pokyn pro model je od té doby přesnější.

**Co chybí:** označená sada skutečných karet se známou známkou. Teprve ta řekne, který model zvolit a jak doladit tabulky srážek v `public/v2-grade-score.js` (`PENALTY`, `CAPS`). Kalibraci v aplikaci (`GET /api/v2/grade-calibration`) plní páry odhad a certifikát od uživatelů. Zveřejní se až od 50 párů.
