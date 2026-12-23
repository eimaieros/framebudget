// Two pages that are slow for different reasons, in a real browser.
//
//   npx playwright install --only-shell chromium && npm run test:browser

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const root = new URL('../../', import.meta.url);
let server, browser, origin;
before(async () => {
  server = createServer(async (req, res) => {
    if (req.url === '/') return res.setHeader('content-type', 'text/html').end('<!doctype html><title>framebudget</title>');
    const body = await readFile(new URL(`.${req.url}`, root)).catch(() => null);
    res.writeHead(body ? 200 : 404, { 'content-type': req.url.endsWith('.html') ? 'text/html' : 'text/javascript' }).end(body);
  });
  await new Promise((resolve) => server.listen(0, () => resolve(undefined)));
  origin = `http://localhost:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** Draws with `draw`, waits for the first tier change and returns its report. */
async function slow(draw) {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  await page.goto(`${origin}/`);
  try {
    return await page.evaluate(async (source) => {
      const { FrameBudget } = await import('/src/index.js');
      const draw = (0, eval)(`(${source})`)();
      return new Promise((resolve, reject) => {
        const fb = new FrameBudget({ adaptToDevice: false, onTierChange: (tier, report) => { fb.stop(); resolve(report); } }).start();
        setTimeout(() => reject(new Error(JSON.stringify(fb.report()))), 20_000);
        requestAnimationFrame(function loop() { draw(); requestAnimationFrame(loop); });
      });
    }, String(draw));
  } finally {
    await page.close();
  }
}

test('a script that takes too long is the CPU, and has a name', async () => {
  const report = await slow(() => function crunch() {
    const until = performance.now() + 70;
    while (performance.now() < until);
  });
  assert.equal(report.tier, 'reduced');
  assert.equal(report.cause, 'cpu');
  assert.ok(report.workMs >= 70, `${report.workMs} ms`);
  assert.ok(report.slowestScript.ms >= 70, JSON.stringify(report.slowestScript));
});

test('so is a page that is laid out again on every frame', async () => {
  const report = await slow(() => {
    const box = document.body.appendChild(document.createElement('div'));
    box.innerHTML = '<p>some <b>text</b></p>'.repeat(12_000);
    let n = 0;
    return () => { box.style.width = `${300 + (n++ % 50)}px`; };
  });
  assert.equal(report.cause, 'cpu', JSON.stringify(report));
});

test('a shader that takes too long is the GPU', async () => {
  // How heavy it has to be depends on the machine, so it looks for that first.
  const report = await slow(() => {
    const canvas = document.body.appendChild(document.createElement('canvas'));
    canvas.width = 400;
    canvas.height = 300;
    const gl = canvas.getContext('webgl2');
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0, 1); }'],
      [gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float; uniform float time; uniform int rounds; out vec4 colour;
        void main() { float x = time; for (int i = 0; i < rounds; i++) x = fract(sin(x + gl_FragCoord.x * 0.013 + float(i)) * 43.7); colour = vec4(x, x, x, 1); }`],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    const time = gl.getUniformLocation(program, 'time');
    const draw = () => { gl.uniform1f(time, performance.now() / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    const millisFor = (/** @type {number} */ rounds) => {
      gl.uniform1i(gl.getUniformLocation(program, 'rounds'), rounds);
      const from = performance.now();
      draw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for it
      return performance.now() - from;
    };
    millisFor(1); // the first one also compiles
    let rounds = 4;
    while (millisFor(rounds) < 45) rounds = Math.ceil(rounds * 1.4);
    return draw;
  });
  assert.equal(report.tier, 'reduced');
  assert.equal(report.cause, 'gpu', JSON.stringify(report));
  assert.ok(report.workMs < report.medianMs / 2, `${report.workMs} of ${report.medianMs} ms`);
});

test('the demo starts, and turns itself down when it is slowed', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/demo/index.html`);
  await page.getByRole('button', { name: 'Slow the main thread' }).click({ clickCount: 6 });
  await page.getByText(/Quality is (reduced|minimal)/).waitFor({ timeout: 20_000 });
  assert.deepEqual(errors, []);
  await page.close();
});
