// Build the pinned CRX3 offline. The repository carries only the public key
// and detached signature. Even a one-byte change requires a new signature.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { crc32 } from 'node:zlib';

const root = import.meta.dirname;
const release = join(root, 'release.json');
const source = join(root, 'src');
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const concat = (...parts) => Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));

// Reproducible STORE zip, fixed DOS epoch, no platform-specific attributes.
function archive() {
  const files = [],
    directory = [];
  let offset = 0;
  for (const entry of readdirSync(source).sort()) {
    const name = Buffer.from(entry),
      body = readFileSync(join(source, entry));
    const common = concat(
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(33),
      u32(crc32(body)),
      u32(body.length),
      u32(body.length),
      u16(name.length),
      u16(0),
    );
    const file = concat(u32(0x04034b50), common, name, body);
    files.push(file);
    directory.push(
      concat(u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset), name),
    );
    offset += file.length;
  }
  const central = concat(...directory);
  return concat(
    ...files,
    central,
    u32(0x06054b50),
    u32(0),
    u16(files.length),
    u16(files.length),
    u32(central.length),
    u32(offset),
    u16(0),
  );
}
function varint(n) {
  return n < 128 ? [n] : [128 | (n & 127), ...varint(n >>> 7)];
}
const field = (tag, bytes) => concat(varint(tag * 8 + 2), varint(bytes.length), bytes);
const [action, path] = process.argv.slice(2);
const key = action === 'sign' ? readFileSync(path) : undefined;
const pinned = key ? undefined : JSON.parse(readFileSync(release, 'utf8'));
const pub = key
  ? createPublicKey(key).export({ type: 'spki', format: 'der' })
  : Buffer.from(pinned.publicKey, 'base64');
const digest = createHash('sha256').update(pub).digest().subarray(0, 16);
const id = digest.toString('hex').replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const zip = archive(),
  data = field(1, digest);
const signed = concat('CRX3 SignedData\0', u32(data.length), data, zip);
const signature = key ? sign('sha256', signed, key) : Buffer.from(pinned.signature, 'base64');
if (
  (!key && pinned.id !== id) ||
  !verify('sha256', signed, { key: pub, format: 'der', type: 'spki' }, signature)
)
  throw new Error('Extension identity or signature mismatch');
const { version } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
if (key)
  writeFileSync(
    release,
    JSON.stringify(
      { id, publicKey: pub.toString('base64'), signature: signature.toString('base64') },
      null,
      2,
    ) + '\n',
  );
if (action === 'install') {
  const header = concat(field(2, concat(field(1, pub), field(2, signature))), field(10000, data));
  const put = (folder, file, content) => {
    const dir = join(path, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), Buffer.isBuffer(content) ? content : JSON.stringify(content));
  };
  put('opt/fleet', 'extension.crx', concat('Cr24', u32(3), u32(header.length), header, zip));
  put('opt/fleet', 'extension.json', { id, version });
  for (const folder of ['opt/google/chrome/extensions', 'usr/share/chromium/extensions']) {
    put(folder, id + '.json', { external_crx: '/opt/fleet/extension.crx', external_version: version });
  }
  for (const folder of ['etc/opt/chrome/native-messaging-hosts', 'etc/chromium/native-messaging-hosts']) {
    put(folder, 'com.chrome_fleet.agent.json', {
      name: 'com.chrome_fleet.agent',
      description: 'Chrome Fleet',
      type: 'stdio',
      path: '/app/apps/browser-agent/dist/native-host.js',
      allowed_origins: ['chrome-extension://' + id + '/'],
    });
  }
}
console.log('Verified Chrome Fleet extension', id, version);
