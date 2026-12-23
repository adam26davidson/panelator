#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const mode = process.env.FAKE_CODEX_MODE || 'ok';
if (process.env.FAKE_CODEX_PID) fs.writeFileSync(process.env.FAKE_CODEX_PID, String(process.pid));
if (mode === 'exit') process.exit(1);
if (mode === 'refuse' || mode === 'refuse-after') process.on('SIGTERM', () => {});
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  const r = JSON.parse(line);
  if (process.env.FAKE_CODEX_TRANSCRIPT) fs.appendFileSync(process.env.FAKE_CODEX_TRANSCRIPT, line + '\n');
  if (mode === 'hang' || mode === 'refuse') return;
  if (mode === 'overflow') { process.stdout.write('x'.repeat(1024 * 1024 + 1)); return; }
  if (mode === 'stderr-overflow') { process.stderr.write('x'.repeat(1024 * 1024 + 1)); return; }
  if (mode === 'malformed') { console.log('not json PRIVATE_ERROR'); return; }
  const send = x => console.log(JSON.stringify(x));
  if (r.method === 'initialize') {
    if (mode === 'init-error') { send({id:r.id,error:{message:'PRIVATE_ERROR'}}); return; }
    if (mode === 'wrong-id') { send({id:9,result:{userAgent:'test'}}); return; }
    if (mode === 'request') { send({id:r.id,method:'credits/redeem',result:{}}); return; }
    send({id:r.id,result:{userAgent:'test'}});
    send({method:'credits/redeem',params:{secret:'PRIVATE_ACCOUNT'}});
  }
  if (r.method === 'account/rateLimits/read') {
    if (mode === 'error') { send({id:r.id,error:{message:'PRIVATE_ERROR'}}); return; }
    const now = Math.floor(Date.now()/1000);
    let primary = {usedPercent:42,windowDurationMins:300,resetsAt:now+3600};
    let secondary = {usedPercent:103,windowDurationMins:10080,resetsAt:now+86400};
    if (mode === 'swap') [primary,secondary] = [secondary,primary];
    if (mode === 'milliseconds') primary.resetsAt *= 1000;
    if (mode === 'duplicate') secondary = primary;
    if (mode === 'string') primary.usedPercent = '42';
    if (mode === 'null') primary = null;
    if (mode === 'passed') primary.resetsAt = now;
    if (mode === 'unknown') primary.windowDurationMins = 301;
    send({id:r.id,result:{accountId:'PRIVATE_ACCOUNT',planType:'PRIVATE_PLAN',rateLimitResetCredits:{availableCount:3},rateLimits:{primary,secondary}}});
  }
});
// Keep pipes open until the reader terminates us, including after a reply.
setInterval(() => {}, 1000);
