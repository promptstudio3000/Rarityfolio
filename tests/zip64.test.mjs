import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,openSync,closeSync,writeSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {zip64} from '../server/zip-stream.mjs';

test('ZIP64 offsets and counts cross both classic limits, with bounded blocks and an independently readable last file', async (t) => {
  const temp = mkdtempSync(join(tmpdir(),'rf-zip64-test-'));
  const file = join(temp,'many.zip');
  const fd = openSync(file,'wx');
  const zeros = Buffer.alloc(1024 * 1024);
  function* entries() {
    function* large() { for (let i=0; i<4097; i++) yield zeros; }
    yield {name:'large.bin', chunks:large()};
    for (let i=0; i<65534; i++) yield {name:'small/'+i, chunks:[]};
    yield {name:'last.txt', chunks:['end']};
  }
  const baseline = process.memoryUsage().rss;
  let peak = baseline, ticks = 0;
  const monitor = setInterval(() => { ticks++; peak = Math.max(peak, process.memoryUsage().rss); }, 15);
  try {
    let pos = 0, pending = [], size = 0;
    function flush() {
      if (size) writeSync(fd,Buffer.concat(pending,size),0,size,pos-size);
      pending = [];
      size = 0;
    }
    for await (const block of zip64(entries())) {
      if (block === zeros) flush(); // A sparse file supplies the same zero bytes.
      else { pending.push(block); size += block.length; }
      pos += block.length;
      if (size >= 262144) flush();
    }
    flush();
    assert.ok(pos > 2**32);
    assert.ok(ticks > 1, 'another task runs before the archive finishes');
    const growth = (peak - baseline) / (1024 ** 2);
    t.diagnostic('ZIP64 peak RSS growth ' + growth.toFixed(1) + ' MiB; timer ticks ' + ticks);
    assert.ok(growth < 384, 'memory stays bounded below a fraction of the payload');

    execFileSync('python3',['-c',[
      'import zipfile,sys',
      'z=zipfile.ZipFile(sys.argv[1])',
      'assert len(z.infolist()) == 65536',
      'assert z.getinfo("large.bin").file_size == 4097 * 1024 * 1024',
      'assert z.getinfo("last.txt").header_offset > 2**32',
      'assert z.read("last.txt") == b"end"'
    ].join('\n'),file]);
  } finally { clearInterval(monitor); closeSync(fd); rmSync(temp,{recursive:true,force:true}); }
});
