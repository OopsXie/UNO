'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const WebSocket = require('ws');

class Client {
  constructor(ws) {
    this.ws = ws;
    this.queue = [];
    this.waiters = [];
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      const index = this.waiters.findIndex(w => w.predicate(msg));
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }
  send(message) { this.ws.send(JSON.stringify(message)); }
  waitFor(predicate, timeout = 5000) {
    const index = this.queue.findIndex(predicate);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: null };
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter(w => w !== waiter);
        reject(new Error('Timed out waiting for WebSocket message: ' + predicate.toString()));
      }, timeout);
      this.waiters.push(waiter);
    });
  }
  wait(type, timeout) { return this.waitFor(msg => msg.type === type, timeout); }
  close() { if (this.ws.readyState === WebSocket.OPEN) this.ws.close(); }
}

let serverProcess;
let port;
const clients = [];

async function openClient() {
  const ws = new WebSocket('ws://127.0.0.1:' + port);
  const client = new Client(ws); // attach message listener before the server can send welcome
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  clients.push(client);
  await client.wait('welcome');
  return client;
}

test('LAN server supports spectator joins, reconnect tokens, and host transfer', async (t) => {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));

  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => {
    clients.forEach(client => client.close());
    if (serverProcess && !serverProcess.killed) serverProcess.kill('SIGTERM');
  });

  let a;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { a = await openClient(); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  assert.ok(a, 'server should accept a WebSocket connection');
  a.send({ type: 'join', nickname: 'Alpha' });
  const aJoined = await a.wait('joined');
  assert.ok(aJoined.resumeToken);
  assert.equal(aJoined.player.isHost, true);

  const b = await openClient();
  b.send({ type: 'join', nickname: 'Bravo' });
  const bJoined = await b.wait('joined');
  assert.equal(bJoined.player.isHost, false);

  a.send({ type: 'start' });
  await a.waitFor(msg => msg.type === 'gameState' && msg.phase === 'playing');
  await b.waitFor(msg => msg.type === 'gameState' && msg.phase === 'playing');

  const spectator = await openClient();
  spectator.send({ type: 'join', nickname: 'Charlie' });
  const spectatorJoined = await spectator.wait('joined');
  assert.equal(spectatorJoined.isSpectator, true);
  const spectatorState = await spectator.wait('gameState');
  assert.equal(spectatorState.isSpectator, true);
  assert.deepEqual(spectatorState.hand, []);
  spectator.send({ type: 'play', cardId: 1 });
  const spectatorError = await spectator.wait('error');
  assert.match(spectatorError.message, /观战玩家/);

  b.close();
  const b2 = await openClient();
  b2.send({ type: 'resume', token: bJoined.resumeToken });
  const bResumed = await b2.wait('joined');
  assert.equal(bResumed.resumed, true);
  assert.equal(bResumed.player.id, bJoined.player.id);

  a.close();
  const hostUpdate = await b2.waitFor(msg => msg.type === 'roomUpdate' && msg.players.some(p => p.nickname === 'Bravo' && p.isHost));
  assert.ok(hostUpdate.players.find(p => p.nickname === 'Bravo').isHost);

  const a2 = await openClient();
  a2.send({ type: 'resume', token: aJoined.resumeToken });
  const aResumed = await a2.wait('joined');
  assert.equal(aResumed.resumed, true);
  assert.equal(aResumed.player.isHost, false);
});
