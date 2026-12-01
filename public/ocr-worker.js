// Both scanners change Tesseract parameters. A whole recognition job owns the worker until done.
let worker, tail = Promise.resolve(), progress;
export function withOcr(job, onProgress) {
  const result = tail.then(async () => {
    progress = onProgress;
    try {
      if (!worker) {
        const {default:tesseract} = await import('/assets/ocr/tesseract.esm.min.js');
        worker = await tesseract.createWorker('eng', 1, {
          workerPath:'/assets/ocr/worker.min.js', corePath:'/assets/ocr/tesseract-core-lstm.wasm.js',
          langPath:'/assets/ocr', workerBlobURL:false, logger:event => progress?.(event)
        });
      }
      return await job(worker);
    } catch (error) {
      const broken=worker;
      worker=null;
      try { await broken?.terminate(); } catch {}
      throw error;
    } finally { progress=null; }
  });
  tail=result.catch(() => {});
  return result;
}
