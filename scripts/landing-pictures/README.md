# Pictures of the landing page

Everything in `public/assets/landing` except the card images is ours: 3D renders of things modelled
in code and screenshots of the app itself. The card images are the ones the app already uses.

Needs `bpy` (Blender as a Python 3.13 package, `pip install bpy pillow`) and Playwright. From the
root of the repository, with `RF_RENDER` pointing at a scratch folder ending with a slash:

1. `node scripts/landing-pictures/textures.cjs $RF_RENDER`, then put the card images as PNG in `$RF_RENDER/t`
   (from the image host the app uses: `charizard`, `pikachu`, `bolt`, `ragavan`, `lucario`, `liliana`, `blastoise`, `venusaur`, `hi-charizard`, `sv03.5-173`, `sv01-245`).
2. `python scripts/landing-pictures/hero.py wide 48 1` and `hero.py tall 48 1` (the first screen; samples, scale).
3. `shots.py card|live|pile|coin|barcode 40 1` and `shots.py spin 24 .5625 0 24` (the camera), `cut.py car|robot`, `coinphoto.py a|b`.
4. `python scripts/landing-pictures/pack.py` writes the WebP files and `things.json`, where the scan frame finds each thing.
5. `node scripts/landing-pictures/app-screens.cjs` takes the app's screens in every language from a server on port 4180, and `pack.py` again packs them.

The screens hide the app's bars and editing controls so that the page itself fits the frame; the data are examples.

A picture's content is part of its address (`?v=`), so replacing a file is enough.
