# Pictures of the landing page

Everything in `public/assets/landing` except the card images is ours: 3D renders of things modelled
in code and screenshots of the app itself. The card images are the ones the app already uses.

## Original assets and app screens

Needs `bpy` (Blender as a Python 3.13 package, `pip install bpy pillow`) and Playwright. From the
root of the repository, with `RF_RENDER` pointing at a scratch folder ending with a slash:

1. `node scripts/landing-pictures/textures.cjs $RF_RENDER`, then put the card images as PNG in `$RF_RENDER/t`
   (from the image host the app uses: `charizard`, `pikachu`, `hi-bolt`, `ragavan`, `lucario`, `liliana`, `blastoise`, `venusaur`, `hi-charizard`, `sv03.5-173`, `sv01-245`).
2. `python scripts/landing-pictures/hero.py wide 48 1` and `hero.py tall 48 1` (the first screen; samples, scale), `end.py end-wide 48 1` and `end.py end-tall 48 1` (the last one).
3. `tiles.py coins|lego|vinyl|cards|cars|mugs 36 .8` (the shelf), `tiles.py box|record 40 1` (the camera) and `tiles.py plego|precord 32 .75` (photos in the app's screens).
4. `shots.py card|pile|coin 40 1` and `shots.py spin 24 .5625 0 24` (the camera), `coinphoto.py a|b`.
5. `python scripts/landing-pictures/pack.py` writes the WebP files and `things.json`, where the scan frame finds each thing.
6. `node scripts/landing-pictures/app-screens.cjs` takes the app's screens in every language from a server on port 4180, and `pack.py` again packs them.

The screens hide the app's bars and editing controls so that the page itself fits the frame; the data are examples.

A picture's content is part of its address (`?v=`), so replacing a file is enough.

## Current landing page

The top of the page, the camera viewfinder and the animated collections use the following build.
Run it from the repository root with Blender 5, Node and the WebP utilities (`cwebp`, `dwebp`, `img2webp`).
Use a new scratch folder when changing an animation. The renderer reuses any completed frames on a retry.

1. Export `RF_RENDER` as the absolute path of a scratch directory with a trailing slash. Prepare textures
   as in step 1 above. Include `bolt.png` for Lightning Bolt and `gardevoir.png` for `sv01-245`.
2. Run `bash scripts/landing-pictures/render-welcome.sh`. It renders a separate composition for narrow
   screens, portrait desk scenes, and a set of small registration images. The scanner uses the app's
   icon set and localized example data. It does not request camera access or contact a recognition service.
3. `positions.cjs` writes `positions.json` using the projected object bounds. Check the close crops of
   the card, binder pockets, LEGO number and barcode against the manual reticles in `server/landing.mjs`
   if their geometry changes.
4. Each animation has 28 frames at 55 ms per frame and plays once. The last frame also has a
   higher-resolution still. To remake only one collection, for example `coins`, run
   `blender -b -t 4 --python-exit-code 1 -P scripts/landing-pictures/collect.py -- coins`
   then `bash scripts/landing-pictures/pack-collect.sh coins`. Match the removal timeout in
   `public/assets/landing/landing.js` to the animation length if changing the timing.

The 24 frames for rotating the robot, the app detail screens, the square source tiles and
the images at the bottom of the landing page use the earlier pipeline above.
