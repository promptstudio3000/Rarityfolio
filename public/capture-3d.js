// 3D view of a Spacesnaiper preview: a Gaussian splat (.spz/.splat/.ply, rendered by Spark) or a GLB
// mesh (three.js GLTFLoader). The libraries in /assets/3d/ (≈5 MB) load only when a viewer opens.

const LIB = '/assets/3d/';

/** The splat format from its first bytes: SPZ is gzip, PLY starts with "ply", otherwise raw .splat. */
export function splatName(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'object.spz';
  if (bytes[0] === 0x70 && bytes[1] === 0x6c && bytes[2] === 0x79) return 'object.ply';
  return 'object.splat';
}

/**
 * Opens the viewer in `box` for the file at `url` (kind 'splat' or 'mesh').
 * Returns a function that stops rendering and frees the GPU memory.
 */
export async function open3d(box, url, kind) {
  const THREE = await import(LIB + 'three.module.js');
  const { OrbitControls } = await import(LIB + 'OrbitControls.js');
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('3d_fetch_' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());

  const renderer = new THREE.WebGLRenderer({ antialias: kind === 'mesh', alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  box.replaceChildren(renderer.domElement);

  let object, watch, spark, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed=true;
    renderer.setAnimationLoop(null);
    watch?.disconnect();
    controls.dispose();
    object?.traverse?.(m => {
      m.geometry?.dispose();
      for (const material of [].concat(m.material || [])) {
        for (const field of Object.values(material)) if (field?.isTexture) field.dispose();
        material.dispose();
      }
    });
    object?.dispose?.();
    spark?.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss?.();
  }
  try {
  if (kind === 'splat') {
    const { SparkRenderer, SplatMesh } = await import(LIB + 'spark.module.js');
    spark = new SparkRenderer({ renderer });
    scene.add(spark);
    object = new SplatMesh({ fileBytes: bytes, fileName: splatName(bytes) });
    scene.add(object);
    await object.initialized;
  } else {
    const { GLTFLoader } = await import(LIB + 'GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
    object = gltf.scene;
    // A mesh without normals would render black under the lights.
    object.traverse((m) => m.isMesh && !m.geometry.attributes.normal && m.geometry.computeVertexNormals());
    // Soft sky light plus a lamp that moves with the camera, so the side being looked at is lit.
    const lamp = new THREE.DirectionalLight(0xffffff, 1.6);
    camera.add(lamp);
    scene.add(object, camera, new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
  }

  // Frame the object: orbit around its centre at a distance that fits it.
  const bounds = kind === 'splat' && object.getBoundingBox ? object.getBoundingBox() : new THREE.Box3().setFromObject(object);
  const centre = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3()).length() || 1;
  controls.target.copy(centre);
  camera.position.copy(centre).add(new THREE.Vector3(0, size * 0.3, size * 1.2));
  camera.near = size / 200;
  camera.far = size * 50;

  const fit = () => {
    const w = box.clientWidth || 320;
    const h = box.clientHeight || 320;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  watch = new ResizeObserver(fit);
  watch.observe(box);
  fit();
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });
  return dispose;
  } catch (error) { dispose(); throw error; }
}
