# Měřicí a reprodukční skripty k auditu skeneru (25. 11. 2026)

Podklady k `design/SKENER-AUDIT.md`. Skripty jen čtou soubory projektu, nic v něm nemění.
Vznikly jako jednorázové pokusy; před dalším použitím je projdi.

## Co je kde

| Složka | Soubor | K čemu | Nález |
|---|---|---|---|
| `repro/` | `seeds_blur_gate.mjs`, `seeds_blur2.mjs` | pojistka proti rozmazání a hodnoty `sharpness()` | L3 |
| `repro/` | `seeds_uid_collision.mjs` | kolize `uid` mezi běhy Live view | L5 |
| `repro/` | `seeds_edge_order.mjs`, `seeds_quaddet_order.mjs` | pořadí rohů z hranového detektoru a z QuadDet | L6 |
| `repro/` | `repro_s11.py` | služba počítá i požadavek, který klient vzdal | S2 |
| `repro/` | `s18_bomb.py` | malé PNG s obřími rozměry a paměť Pillow | S1 |
| `detector/` | `bench-detector-mt.mjs`, `time-detector.mjs` | doba inference detektoru v ort-web podle vstupu | L1, kap. 4.1 |
| `detector/` | `make_scenes.py`, `eval_sizes.py`, `qd.py`, `eval_detector.onnx_area.json` | nalezené karty podle velikosti karty a vstupu | L14, kap. 4.2 |
| `detector/` | `inspect_model.py` | výpis ONNX modelu detektoru | – |
| `pixels/` | `px_experiment.py`, `px_results.json`, `px_log.txt` | kolik pixelů potřebuje čtečka čísla (nedokončeno, 7 z 25 fotek) | K2, kap. 4.3 |
| `server/` | `exp00_baseline.py`, `exp01_timing.py`, `lib.py`, `exp00.json`, `exp01.json` | základní přesnost na 25 fotkách, časy matcheru a čtečky | S3, kap. 4.4 |

## Spuštění

- Skripty `.mjs` potřebují jen Node 24: `node detector/bench-detector-mt.mjs 1`.
  `seeds_blur_gate.mjs` a `seeds_quaddet_order.mjs` čekají obrázky karet ve formátu BMP jako argumenty.
- Skripty `.py` potřebují numpy, Pillow, onnxruntime a (detektor) OpenCV. `detector/*.py` čtou proměnné
  `REPO` (kořen projektu) a `S` (pracovní složka pro scény a výstupy). Modely berou z
  `runtime/scan-ml/cardcorpus`, fotky z `runtime/scan-testset`.
- Více vláken v `bench-detector-mt.mjs` v Node nefunguje (běh s 4 vlákny skončil chybou).
