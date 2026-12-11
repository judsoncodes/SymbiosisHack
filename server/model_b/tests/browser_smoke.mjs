// Run from the repository root with Node 22+ and a Chromium executable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const children = [];
const frontendPort = process.env.M4_FRONTEND_PORT || '5174';
const expressPort = process.env.M4_EXPRESS_PORT || '5000';
const fastApiPort = process.env.M4_FASTAPI_PORT || '8001';
const site = 'http://127.0.0.1:' + frontendPort;
const express = 'http://127.0.0.1:' + expressPort;
const pythonReady = 'http://127.0.0.1:' + fastApiPort + '/ready';
const python = process.env.M4_PYTHON || 'python';
const chrome = process.env.M4_CHROMIUM;
assert(chrome, 'Set M4_CHROMIUM to the local Chromium executable');

function start(label, executable, args, options = {}) {
  const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const result = { child, label, output: '', failure: null };
  children.push(result);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { result.output = (result.output + String(chunk)).slice(-4500); });
  }
  child.on('error', (error) => { result.failure = error; });
  return result;
}

function startFastApi() {
  return start('FastAPI', python, ['-B', '-m', 'uvicorn', 'server.model_b.app:app',
    '--host', '127.0.0.1', '--port', fastApiPort, '--workers', '1']);
}

async function until(check, label, timeout = 26000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const process of children) {
      if (process.failure || process.child.exitCode !== null) {
        throw new Error(process.label + ' stopped. ' + (process.failure ?? process.output));
      }
    }
    const value = await check();
    if (value) return value;
    await delay(60);
  }
  throw new Error('Timed out waiting for ' + label + '.\n'
    + children.map(({ label: service, output }) => service + ': ' + output).join('\n'));
}

async function ready(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return response.ok ? response : false;
  } catch {
    return false;
  }
}

async function free(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(500) });
  } catch {
    return;
  }
  throw new Error('Stop the existing listener before running the smoke test at ' + url);
}

const messages = new Map();
const browserErrors = [];
const networkErrors = [];
const observationRequests = new Map();
let intentionalOutage = false;
let socket;
let id = 0;
function command(method, params = {}) {
  const request = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chromium did not answer ' + method)), 8000);
    messages.set(request, (response) => {
      clearTimeout(timer);
      if (response.error) reject(new Error(method + ': ' + response.error.message));
      else resolve(response.result);
    });
    socket.send(JSON.stringify({ id: request, method, params }));
  });
}

async function evaluate(expression) {
  const response = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || expression);
  return response.result.value;
}

const has = (text) => 'document.body.innerText.includes(' + JSON.stringify(text) + ')';
const status = 'document.querySelector(".model-b-position")?.textContent';
const history = '[...document.querySelectorAll(".model-b-history tbody tr")].map(row => row.innerText)';
const click = (text) => evaluate(
  '[...document.querySelectorAll("button")].find(x => !x.disabled && x.textContent.trim()==='
  + JSON.stringify(text) + ')?.click()');
async function select(label, value) {
  await evaluate('(() => { const elem = [...document.querySelectorAll(".model-b-controls label")]'
    + '.find(x => x.textContent.startsWith(' + JSON.stringify(label) + ')).querySelector("select");'
    + 'elem.value = ' + JSON.stringify(value) + '; elem.dispatchEvent(new Event("change", {bubbles:true})); })()');
}
async function observe(position) {
  await until(() => evaluate('(' + status + ')?.startsWith(' + JSON.stringify(position + ' /') + ')'),
    'observation ' + position);
}

async function pauseAt(position) {
  await evaluate(`(() => {
    const replay = document.querySelector('#historical-replay');
    const counter = replay.querySelector('.model-b-position');
    const observer = new MutationObserver(() => {
      if (!counter.textContent.trim().startsWith(${JSON.stringify(position + ' /')})) return;
      observer.disconnect();
      replay.querySelector('.model-b-play').click();
    });
    observer.observe(counter, { childList: true, characterData: true, subtree: true });
  })()`);
}

async function expectPage(route, heading) {
  const href = route === 'home' ? site + '/' : site + '/#' + route;
  await until(() => evaluate(`location.href === ${JSON.stringify(href)}
    && document.querySelector('main h1')?.textContent === ${JSON.stringify(heading)}
    && document.querySelector('.workspace-navigation [aria-current="page"]')?.href === location.href`),
  'active page ' + route);
}

async function refreshPage(route, heading) {
  await evaluate('window.beforeRefresh = true');
  await command('Page.reload');
  await until(() => evaluate('!window.beforeRefresh'), 'completed refresh');
  await expectPage(route, heading);
}

async function capture(name, width, fullPage = false) {
  await evaluate('document.fonts.ready.then(() => window.scrollTo(0, 0))');
  assert.equal(await evaluate('innerWidth'), width);
  assert(await evaluate('document.documentElement.scrollWidth === document.documentElement.clientWidth'),
    'page has horizontal overflow');
  assert(await evaluate(`(() => {
    const header = document.querySelector('.site-header').getBoundingClientRect();
    const main = document.querySelector('main').getBoundingClientRect();
    return header.width === document.documentElement.clientWidth && main.top >= header.bottom;
  })()`), 'shared header should span the page above its content');
  const directory = process.env.M4_NAV_SCREENSHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  const options = { format: 'png' };
  if (fullPage) {
    const { cssContentSize } = await command('Page.getLayoutMetrics');
    options.captureBeyondViewport = true;
    options.clip = { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 };
  }
  const screenshot = await command('Page.captureScreenshot', options);
  writeFileSync(join(directory, name + '.png'), Buffer.from(screenshot.data, 'base64'));
}

const previousRoutes = [
  ['icu', 'Ventilator asynchrony'], ['ventilation', 'Ventilation trends'], ['monitor', 'Respiratory monitor'],
];
const clickNav = (route) => evaluate(`[...document.querySelectorAll('.workspace-navigation a')]
  .find(link => link.hash === ${JSON.stringify(route === 'home' ? '' : '#' + route)}).click()`);

async function openReplayFromLanding() {
  await evaluate('document.querySelector(".landing-replay-link").click()');
  await until(() => evaluate('document.querySelector(".login-card button[type=submit]") !== null'),
    'workspace sign-in after leaving the landing page');
  await evaluate('document.querySelector(".room-tile:nth-child(2)").click()');
  await evaluate('document.querySelector(".login-card button[type=submit]").click()');
  await expectPage('risk', 'Historical ICU replay');
}

try {
  await Promise.all([free(site), free(express + '/health'), free(pythonReady)]);
  const initialFastApi = startFastApi();
  start('Express', process.execPath, ['index.js'], { cwd: 'server', env: {
    ...process.env, PORT: expressPort, ENABLE_MODEL_B_REPLAY: 'true', MODEL_B_PORT: fastApiPort,
    ENABLE_BENCH_TELEMETRY: 'false', VYRA_EXPRESS_HOST: '127.0.0.1',
  } });
  start('Vite', process.execPath, [
    'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', frontendPort, '--bypass-lock',
  ], {
    cwd: 'client', env: { ...process.env, VITE_API_URL: '/api', VYRA_EXPRESS_PORT: expressPort },
  });
  await until(() => ready(pythonReady), 'direct FastAPI readiness', 60000);
  await until(() => ready(express + '/model-b/ready'), 'Express replay proxy');
  const readiness = await until(() => ready(site + '/api/model-b/ready'), 'Vite replay proxy');
  assert.equal((await readiness.json()).status, 'ready');
  const profile = mkdtempSync(join(tmpdir(), 'milestone4-chromium-'));
  const debugPortFile = join(profile, 'DevToolsActivePort');
  start('Chromium', chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--window-size=1440,1050', 'about:blank']);
  const tab = await until(async () => {
    if (!existsSync(debugPortFile)) return false;
    const [debugPort] = readFileSync(debugPortFile, 'utf8').split(/\r?\n/);
    const targets = await ready(`http://127.0.0.1:${debugPort}/json/list`);
    return targets && (await targets.json()).find((entry) => entry.type === 'page');
  }, 'Chromium debugging page');
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const response = JSON.parse(data);
    if (response.method === 'Runtime.exceptionThrown') {
      browserErrors.push(response.params.exceptionDetails.exception?.description ?? response.params.exceptionDetails.text);
    }
    if (response.method === 'Network.requestWillBeSent') {
      const { request, requestId } = response.params;
      if (request.url === site + '/api/model-b/observations') {
        observationRequests.set(requestId, JSON.parse(request.postData));
      }
    }
    if (response.method === 'Network.responseReceived') {
      const { url, status: code } = response.params.response;
      if (url.startsWith(site) && code >= 400
          && !(intentionalOutage && url.startsWith(site + '/api/model-b/') && code === 503)) {
        networkErrors.push({ url, code });
      }
    }
    if (response.id && messages.has(response.id)) {
      messages.get(response.id)(response);
      messages.delete(response.id);
    }
  });
  await command('Runtime.enable');
  await command('Page.enable');
  await command('Network.enable');
  await command('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: site + '/' });
  await expectPage('home', 'Respiratory trends');
  assert(await evaluate(has('Recorded minute 30')));
  assert(await evaluate(has('No validated model') + ' && ' + has('Recording context')));
  assert(await evaluate('!document.querySelector(".risk-number") && !document.querySelector(".risk-metrics table")'));
  await until(() => evaluate('document.querySelector(".brand-logo")?.naturalWidth > 0'), 'VYRA logo');
  assert(await evaluate('!document.querySelector(".login-card") && !localStorage.getItem("vyra_operator_session_v1")'));
  await refreshPage('home', 'Respiratory trends');
  await capture('landing-desktop', 1366);
  await openReplayFromLanding();
  await until(() => evaluate(has('10.76 false alerts per scored patient-day')), 'frozen model and evaluation metric');
  assert(await evaluate(has('No validated model')));
  assert(await evaluate(has('Double-trigger forecast (next 10 minutes)')));
  assert(await evaluate(has('This is a retrospective research prototype, not a medical device. It does not replace clinical judgement, certified alarms, or ventilator safety systems.')));

  await pauseAt(1);
  await click('Play');
  await observe(1);
  assert(await evaluate(has('The next ten-minute interval is missing.')));
  assert(await evaluate('document.querySelector(".model-b-outcome strong").textContent === "—"'));
  await delay(1450);
  await observe(1);
  await select('Playback speed', '4');
  await pauseAt(2);
  await click('Resume');
  await observe(2);
  assert(await evaluate(has('Recording gap before this bin')));
  await pauseAt(3);
  await click('Resume');
  await observe(3);
  assert(await evaluate(has('53.91%')));
  assert(await evaluate(has('Replay alert')));
  assert(await evaluate(has('Model feature contributions — non-causal')));
  assert(await evaluate(has('Base −1.533081') + ' || ' + has('Base -1.533081')));
  assert(await evaluate(has('Recorded bin summary') + ' && ' + has('Algorithm-derived count')));
  assert(await evaluate('document.querySelector(".model-b-history canvas") !== null'));
  const replayed = await evaluate(history);
  assert.equal(replayed.length, 3);
  const [firstRequestId, firstRequest] = [...observationRequests].at(-1);
  const firstResponse = JSON.parse((await command('Network.getResponseBody', { requestId: firstRequestId })).body);
  assert.equal(firstResponse.status, 'scored');
  assert.equal(firstResponse.position, 3);
  assert.equal(firstResponse.timestamp, firstRequest.timestamp);
  assert.equal(await evaluate('document.querySelector(".model-b-outcome strong").textContent'),
    (firstResponse.probability * 100).toFixed(2) + '%');
  await capture('model-b-replay-desktop', 1366);
  await capture('replay-evidence-full', 1366, true);

  const proof = process.env.M4_SCREENSHOT;
  if (proof) {
    const screenshot = await command('Page.captureScreenshot', { format: 'png' });
    mkdirSync(dirname(proof), { recursive: true });
    writeFileSync(proof, Buffer.from(screenshot.data, 'base64'));
  }
  await click('Reset');
  await observe(0);
  assert.equal((await evaluate(history)).length, 0);
  await pauseAt(3);
  await click('Play');
  await observe(3);
  assert.deepEqual(await evaluate(history), replayed);
  assert.notEqual([...observationRequests.values()].at(-1).session_id, firstRequest.session_id);

  intentionalOutage = true;
  const fastApiExit = once(initialFastApi.child, 'exit');
  initialFastApi.child.kill();
  await fastApiExit;
  children.splice(children.indexOf(initialFastApi), 1);
  await until(() => evaluate(has('Model B replay service unavailable. Playback has stopped.')), 'disconnected banner');
  assert.equal((await fetch(site + '/api/model-b/ready')).status, 503);
  assert(await evaluate('document.querySelector(".model-b-play").disabled'));
  assert(await evaluate('document.querySelector(".model-b-outcome strong").textContent === "—"'));
  assert(await evaluate('!document.querySelector(".model-b-outcome .model-b-alert")'));
  assert(await evaluate(has('Measurements unavailable while playback is disconnected.')));
  assert.deepEqual(await evaluate(history), replayed);
  await capture('replay-disconnected', 1366);
  startFastApi();
  await until(() => ready(pythonReady), 'restarted FastAPI', 60000);
  await until(() => evaluate('!document.querySelector(".model-b-play").disabled && ' + has('Ready to start')),
    'automatic recovery without refreshing the browser');
  intentionalOutage = false;
  await observe(0);
  assert.equal((await evaluate(history)).length, 0);
  await pauseAt(1);
  await click('Play');
  await observe(1);

  await select('Replay patient', 'P003');
  await observe(0);
  assert.equal((await evaluate(history)).length, 0);
  await pauseAt(1);
  await click('Play');
  await observe(1);
  assert.notEqual((await evaluate(history))[0], replayed[2]);

  await refreshPage('risk', 'Historical ICU replay');
  await evaluate('history.back()');
  await expectPage('home', 'Respiratory trends');
  for (const [route, expected] of previousRoutes) {
    await clickNav(route);
    await expectPage(route, expected);
    await refreshPage(route, expected);
    await capture('page-' + route, 1366);
    if (route === 'icu') {
      assert(!(await evaluate(has('30-minute forecast score') + ' || ' + has('Held-out patient results'))));
      assert(await evaluate(has('cmH₂O')));
    }
  }

  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('localStorage.removeItem("vyra_operator_session_v1")');
  await command('Page.navigate', { url: 'about:blank' });
  await until(() => evaluate('location.href === "about:blank"'), 'cleared desktop page');
  await command('Page.navigate', { url: site + '/' });
  await expectPage('home', 'Respiratory trends');
  await refreshPage('home', 'Respiratory trends');
  await capture('landing-mobile', 390);
  await openReplayFromLanding();
  await until(() => evaluate(has('10.76 false alerts per scored patient-day')), 'mobile replay readiness');
  await pauseAt(3);
  await click('Play');
  await observe(3);
  await capture('model-b-replay-mobile', 390);
  await refreshPage('risk', 'Historical ICU replay');
  await evaluate('history.back()');
  await expectPage('home', 'Respiratory trends');
  for (const [route, expected] of previousRoutes) {
    await clickNav(route);
    await expectPage(route, expected);
    await refreshPage(route, expected);
  }
  await clickNav('home');
  await expectPage('home', 'Respiratory trends');
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(networkErrors, []);
  console.log('Chromium passed landing, replay, Back, refresh and existing routes at 1366×768 and 390×844.');
  console.log('Replay readiness, controls, censoring, gaps, deterministic reset, patient isolation, contributions, raw measures and frozen metrics passed.');
  console.log('Browser verified an actual FastAPI response, paused-service disconnection, suppression of stale current results and recovery without reload.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await command('Browser.close').catch(() => {});
  }
  socket?.close();
  for (const { child } of children.reverse()) child.kill();
}
