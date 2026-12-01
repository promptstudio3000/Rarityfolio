import { createReadStream } from 'node:fs';
import { crc32 } from 'node:zlib';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// ZIP64, stored entries with a trailing descriptor. The central directory is spooled to disk
// so archive size and entry count do not determine heap usage. Node streams apply backpressure.
export async function* zip64(entries) {
  const temp = await mkdtemp(join(tmpdir(), 'rarityfolio-zip-'));
  let directory;
  try {
    directory = await open(join(temp, 'directory'), 'wx+');
    let offset = 0n, count = 0n, directoryBytes = 0n;
    let pending = [], pendingBytes = 0;
    async function flush() {
      if (!pendingBytes) return;
      await directory.writeFile(Buffer.concat(pending, pendingBytes));
      pending = [];
      pendingBytes = 0;
    }
    const now = new Date();
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    for await (const entry of entries) {
      const name = Buffer.from(entry.name);
      const local = Buffer.alloc(30 + name.length + 20);
      local.writeUInt32LE(0x04034b50);
      local.writeUInt16LE(45, 4);
      local.writeUInt16LE(0x0808, 6);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(0xffffffff, 18);
      local.writeUInt32LE(0xffffffff, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(20, 28);
      name.copy(local, 30);
      local.writeUInt16LE(1, 30 + name.length);
      local.writeUInt16LE(16, 32 + name.length);
      yield local;

      let crc = 0, size = 0n;
      for await (const part of entry.chunks) {
        const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part);
        crc = crc32(bytes, crc);
        size += BigInt(bytes.length);
        yield bytes;
      }
      const descriptor = Buffer.alloc(24);
      descriptor.writeUInt32LE(0x08074b50);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeBigUInt64LE(size, 8);
      descriptor.writeBigUInt64LE(size, 16);
      yield descriptor;

      const central = Buffer.alloc(46 + name.length + 28);
      central.writeUInt32LE(0x02014b50);
      central.writeUInt16LE(45, 4);
      central.writeUInt16LE(45, 6);
      central.writeUInt16LE(0x0808, 8);
      central.writeUInt16LE(time, 12);
      central.writeUInt16LE(date, 14);
      central.writeUInt32LE(crc, 16);
      central.writeUInt32LE(0xffffffff, 20);
      central.writeUInt32LE(0xffffffff, 24);
      central.writeUInt16LE(name.length, 28);
      central.writeUInt16LE(28, 30);
      central.writeUInt32LE(0xffffffff, 42);
      name.copy(central, 46);
      const extra = 46 + name.length;
      central.writeUInt16LE(1, extra);
      central.writeUInt16LE(24, extra + 2);
      central.writeBigUInt64LE(size, extra + 4);
      central.writeBigUInt64LE(size, extra + 12);
      central.writeBigUInt64LE(offset, extra + 20);
      pending.push(central);
      pendingBytes += central.length;
      directoryBytes += BigInt(central.length);
      if (pendingBytes >= 65536) await flush();
      offset += BigInt(local.length + descriptor.length) + size;
      count++;
    }
    await flush();
    if (directoryBytes) yield* createReadStream(join(temp, 'directory'));
    const end = Buffer.alloc(98);
    end.writeUInt32LE(0x06064b50);
    end.writeBigUInt64LE(44n, 4);
    end.writeUInt16LE(45, 12);
    end.writeUInt16LE(45, 14);
    end.writeBigUInt64LE(count, 24);
    end.writeBigUInt64LE(count, 32);
    end.writeBigUInt64LE(directoryBytes, 40);
    end.writeBigUInt64LE(offset, 48);
    end.writeUInt32LE(0x07064b50, 56);
    end.writeBigUInt64LE(offset + directoryBytes, 64);
    end.writeUInt32LE(1, 72);
    end.writeUInt32LE(0x06054b50, 76);
    end.writeUInt16LE(0xffff, 84);
    end.writeUInt16LE(0xffff, 86);
    end.writeUInt32LE(0xffffffff, 88);
    end.writeUInt32LE(0xffffffff, 92);
    yield end;
  } finally {
    await directory?.close();
    await rm(temp, {recursive: true, force: true});
  }
}
