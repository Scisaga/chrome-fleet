import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, chown, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// A disposable trust store mounted only in the networkless browser fixture.
// Both the CONNECT tunnel and Chrome's TLS verification remain enabled.
export async function proxyTrust(root: string) {
  const dir = join(root, 'nss');
  await mkdir(dir);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=api.ipify.org',
      '-addext',
      'subjectAltName=DNS:api.ipify.org',
      '-keyout',
      'fixture.key',
      '-out',
      'fixture.crt',
    ],
    { cwd: dir, stdio: 'ignore' },
  );
  const certutil = process.env.FLEET_QA_CERTUTIL || 'certutil';
  execFileSync(certutil, ['-N', '--empty-password', '-d', 'sql:' + dir]);
  execFileSync(certutil, [
    '-A',
    '-d',
    'sql:' + dir,
    '-n',
    'fixture',
    '-t',
    'C,,',
    '-i',
    join(dir, 'fixture.crt'),
  ]);
  for (const file of await readdir(dir)) await chown(join(dir, file), 1000, 1000);
  await chown(dir, 1000, 1000);
  return [
    '--add-host',
    'api.ipify.org:127.0.0.1',
    '-v',
    dir + ':/home/fleet/.pki/nssdb',
    '-v',
    dir + ':/home/fleet/.local/share/pki/nssdb',
  ];
}
export const testProxy = { server: 'http://127.0.0.1:8282', username: 'test', password: 'local' };
export const proxyFixture = String.raw`
const fs=require('fs'),http=require('http'),https=require('https'),net=require('net');
const file=name=>fs.readFileSync('/home/fleet/.pki/nssdb/fixture.'+name);
const serve=(req,res)=>{res.setHeader('Content-Type','application/json');res.end('{"ip":"192.0.2.17"}');};
http.createServer(serve).listen(80,'127.0.0.1');
https.createServer({key:file('key'),cert:file('crt')},serve).listen(443,'127.0.0.1');
const authorized=req=>req.headers['proxy-authorization']==='Basic '+Buffer.from('test:local').toString('base64');
const proxy=http.createServer((req,res)=>{
  if(!authorized(req)||new URL(req.url).hostname!=='api.ipify.org'){res.writeHead(407);res.end();return;}
  serve(req,res);
});
proxy.on('connect',(req,socket,head)=>{
  if(!authorized(req)||req.url!=='api.ipify.org:443'){socket.destroy();return;}
  const route=net.connect(443,'127.0.0.1',()=>{
    socket.write('HTTP/1.1 200 OK\r\n\r\n');
    if(head.length)route.write(head);
    socket.pipe(route).pipe(socket);
  });
  socket.on('error',()=>route.destroy());
  route.on('error',()=>socket.destroy());
});
proxy.listen(8282,'127.0.0.1');
`;
export function checkProxy(result: any, success: boolean) {
  assert.deepEqual(
    result.checks.map((c: any) => c.protocol),
    ['http', 'https'],
  );
  for (const check of result.checks) {
    assert.equal(check.success, success, JSON.stringify(check));
    assert.ok(check.latencyMs >= 0);
    if (success) assert.equal(check.ip, '192.0.2.17');
  }
}
