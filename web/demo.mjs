// Account-free synthetic demo mode data and canvas desktop renderer (zero personal data).
import { DEFAULT_SETTINGS } from './settings-store.mjs';

export function demoDevices() {
  return [
    { deviceId: 'demo-office-pc-0001', displayName: '公司工作站 Studio-PC', deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1, appVersion: '5.13.2', chSdkVersion: '2.5.2', lastSeenAtMs: Date.now() },
    { deviceId: 'demo-home-pc-0002', displayName: '家里台式机 Home-PC', deviceType: 'local', onlineFlag: true, xdeskViewFlag: 1, appVersion: '5.13.2', chSdkVersion: '2.5.2', lastSeenAtMs: Date.now() },
    { deviceId: 'demo-lab-pc-0003', displayName: '实验室测试机 Lab-PC', deviceType: 'local', onlineFlag: false, xdeskViewFlag: 1, appVersion: '5.13.2', chSdkVersion: '2.5.2', lastSeenAtMs: Date.now() - 3600000 },
    { deviceId: 'demo-cloud-0004', displayName: '云端沙箱 Cloud-01', deviceType: 'cloud', onlineFlag: true, xdeskViewFlag: 0, appVersion: '5.13.2', chSdkVersion: '2.5.3', lastSeenAtMs: Date.now() }
  ];
}

export function mockApi(url, opts = {}) {
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (url === '/api/status') return Promise.resolve({
    version: '1.3.0', hasToken: true, tokenExpired: false, accountMasked: '138****0000',
    apiBase: 'https://www.codebuddy.cn', gatewayIps: [], autoConfig: true, settings: { ...DEFAULT_SETTINGS }
  });
  if (url === '/api/self') return Promise.resolve({ deviceId: 'demo-local-device-0001', deviceName: 'My-Laptop', userName: 'DemoUser' });
  if (url === '/api/devices') return Promise.resolve({ devices: demoDevices() });
  if (url === '/api/auto-config') return Promise.resolve({ ok: true, hasToken: true, accountMasked: '138****0000', deviceId: 'demo-local-device-0001' });
  if (url === '/api/config') return Promise.resolve({ ok: true, gatewayIps: body.gatewayIps || [], apiBase: body.apiBase || 'https://www.codebuddy.cn' });
  if (url === '/api/remote/stop') return Promise.resolve({ ok: true });
  return Promise.resolve({ ok: true });
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Array.isArray(r) ? r : [r, r, r, r];
  ctx.beginPath();
  ctx.moveTo(x + rr[0], y);
  ctx.lineTo(x + w - rr[1], y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr[1]);
  ctx.lineTo(x + w, y + h - rr[2]); ctx.quadraticCurveTo(x + w, y + h, x + w - rr[2], y + h);
  ctx.lineTo(x + rr[3], y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr[3]);
  ctx.lineTo(x, y + rr[0]); ctx.quadraticCurveTo(x, y, x + rr[0], y);
  ctx.closePath();
}

let demoRaf = null;
export function startDemoDesktop(canvas, isSessionActive) {
  cancelAnimationFrame(demoRaf);
  const ctx = canvas.getContext('2d');
  const draw = () => {
    if (!isSessionActive()) return;
    const w = canvas.width = canvas.clientWidth || 1280;
    const h = canvas.height = canvas.clientHeight || 800;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#0f2a52'); g.addColorStop(.5, '#174b8c'); g.addColorStop(1, '#2a7bc4');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(120,200,255,0.14)';
    ctx.beginPath(); ctx.arc(w * .78, h * .28, w * .22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.quadraticCurveTo(w * .4, h * .55, w, h * .85); ctx.lineTo(w, h); ctx.fill();

    const wx = w * .12, wy = h * .13, ww = w * .72, wh = h * .66;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 40;
    ctx.fillStyle = '#161b26'; roundRect(ctx, wx, wy, ww, wh, 12); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#222a3a'; roundRect(ctx, wx, wy, ww, 36, [12, 12, 0, 0]); ctx.fill();
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(wx + 20 + i * 18, wy + 18, 5, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = '#1c2331'; ctx.fillRect(wx + 1, wy + 36, 150, wh - 36);
    ctx.font = '12px monospace';
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle = i === 3 ? 'rgba(77,141,255,.2)' : 'rgba(148,163,184,.18)';
      ctx.fillRect(wx + 14, wy + 52 + i * 22, 112 - (i % 4) * 18, 8);
    }
    const codeLines = 22;
    for (let i = 0; i < codeLines; i++) {
      const yy = wy + 58 + i * 22;
      ctx.fillStyle = 'rgba(148,163,184,.35)'; ctx.fillText(String(i + 1).padStart(2, '0'), wx + 168, yy);
      const palette = ['#7dd3fc', '#c4b5fd', '#86efac', '#fcd34d', '#94a3b8'];
      let xx = wx + 205 + (i % 4) * 14;
      const n = 3 + (i * 7) % 5;
      for (let k = 0; k < n; k++) {
        const segW = 34 + ((i * 31 + k * 47) % 90);
        ctx.fillStyle = palette[(i + k) % palette.length] + 'aa';
        roundRect(ctx, xx, yy - 9, segW, 11, 3); ctx.fill();
        xx += segW + 14;
        if (xx > wx + ww - 120) break;
      }
    }
    ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.fillRect(0, h - 44, w, 44);
    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ef4444', '#94a3b8'][i];
      roundRect(ctx, w / 2 - 150 + i * 44, h - 34, 26, 24, 6); ctx.fill();
    }
    demoRaf = requestAnimationFrame(draw);
  };
  demoRaf = requestAnimationFrame(draw);
}

export function fillDemoHud($, isSessionActive) {
  const tick = () => {
    if (!isSessionActive()) return;
    const rtt = 11 + Math.round(Math.sin(Date.now() / 2300) * 3);
    $('topRtt').textContent = rtt + ' ms'; $('topRtt').className = 'ok';
    $('topFps').textContent = '60 fps';
    $('hRtt').textContent = rtt + ' ms';
    $('hLat').textContent = (rtt / 2 + 8).toFixed(0) + ' ms';
    $('hFps').textContent = '60';
    $('hBr').textContent = '9.6 Mbps';
    $('hRes').textContent = '1920×1080';
    $('hJit').textContent = '1.2 ms';
    $('hLoss').textContent = '0.00%';
    setTimeout(tick, 1000);
  };
  tick();
}
