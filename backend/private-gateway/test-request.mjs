// Schannel requires revocation information that Caddy's isolated test CA does
// not publish. Use Node's TLS verifier with this run's sole trust anchor.
import { readFileSync } from 'node:fs';
import { request } from 'node:https';

try {
  const {port,caFile,path,password,origin,body} = JSON.parse(readFileSync(0,'utf8'));
  const hostname = 'operator.invariantlab.test';
  const headers = {Host:hostname};
  if (origin) headers.Origin = origin;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await new Promise((resolve,reject) => {
    const req = request({
      hostname,port,servername:hostname,ca:readFileSync(caFile),rejectUnauthorized:true,
      lookup:(_name, options, done) => options.all
        ? done(null,[{address:'127.0.0.1',family:4}]) : done(null,'127.0.0.1',4),
      path,headers,method:body ? 'POST' : 'GET',auth:password ? 'operator:' + password : undefined,
      agent:false,signal:AbortSignal.timeout(6000)
    },resolve);
    req.once('error',reject);
    req.end(body || undefined);
  });
  if (!response.socket.authorized) throw new Error();
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  process.stdout.write(JSON.stringify({Status:response.statusCode,Body:Buffer.concat(chunks).toString('utf8')}));
} catch {
  process.stderr.write('The verified loopback TLS request failed.\n');
  process.exitCode = 1;
}
