# Pictures of the landing page

Everything in `public/assets/landing` except the card images is ours: 3D renders of things modelled
in code and screenshots of the app itself. The card images are the ones the app already uses.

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

The page uses the existing DM Sans variable font. Resize the desktop hero to 800 px wide for
`hero-tall-sm.webp` and the phone crop to 1360 px wide for `hero-wide-sm.webp`.

## Live, binder and grading

Run `blender -b -t 4 -P scripts/landing-pictures/capture.py` from the repository root with the
same RF_RENDER directory. Use the existing card textures in its `t` folder, including
`bolt.png` (Lightning Bolt). Encode the three output PNGs with `cwebp -m 6 -q 81` and place
`scene-live.webp`, `scene-binder.webp` and `scene-grade.webp` in `public/assets/landing/`.
The landing page renders these as static images with interface overlays.
