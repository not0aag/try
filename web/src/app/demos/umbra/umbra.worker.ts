/// <reference lib="webworker" />
import init, { Sky } from '../../../wasm/umbra/umbra';
import { assetUrl } from '../../wasm';
import type { Answer, Ask } from './sky';

/** The range `umbra list` covers on the trimmed file: it holds 2017-01-01 to 2031-01-01. */
const FROM = '2017-01-02';
const TO = '2031-01-01';
/** Coarser than `umbra map`'s default 1 degree, which takes about 2.7 s in wasm. */
const GRID_STEP = 2;

const reply = (a: Answer) => postMessage(a);

const ready = (async () => {
  const [, spk] = await Promise.all([
    init({ module_or_path: assetUrl('wasm/umbra/umbra_bg.wasm') }),
    fetch(assetUrl('umbra/de421-2017-2030.bsp')).then((r) => {
      if (!r.ok) throw new Error(`ephemeris: HTTP ${r.status}`);
      return r.arrayBuffer();
    }),
  ]);
  const sky = new Sky(new Uint8Array(spk));
  const t0 = performance.now();
  const eclipses = JSON.parse(sky.list(FROM, TO));
  reply({ kind: 'list', eclipses, ms: performance.now() - t0 });
  return sky;
})();

ready.catch((e) => reply({ kind: 'error', message: String(e) }));

function answer(sky: Sky, ask: Ask): Answer {
  switch (ask.kind) {
    case 'pick': {
      const picked = JSON.parse(sky.pick(ask.date));
      return {
        kind: 'pick',
        date: ask.date,
        line: picked.line,
        greatest: picked.greatest,
        path: JSON.parse(sky.path()),
      };
    }
    case 'zone': {
      const t0 = performance.now();
      const zone = JSON.parse(sky.zone(GRID_STEP));
      return { kind: 'zone', date: ask.date, zone, ms: performance.now() - t0 };
    }
    case 'where':
      return {
        kind: 'where',
        date: ask.date,
        lat: ask.lat,
        lon: ask.lon,
        seen: JSON.parse(sky.where(ask.lat, ask.lon)),
      };
    case 'disc': {
      const [u, v, sun, moon, altitude, hidden] = sky.disc(ask.lat, ask.lon, ask.t);
      const disc = { t: ask.t, clock: sky.clock(ask.t), u, v, sun, moon, altitude, hidden };
      return { kind: 'disc', date: ask.date, lat: ask.lat, lon: ask.lon, disc };
    }
  }
}

function isAsk(m: unknown): m is Ask {
  const a = m as Ask;
  if (typeof a !== 'object' || a === null || typeof a.date !== 'string') return false;
  switch (a.kind) {
    case 'pick':
    case 'zone':
      return true;
    case 'where':
      return Number.isFinite(a.lat) && Number.isFinite(a.lon);
    case 'disc':
      return Number.isFinite(a.lat) && Number.isFinite(a.lon) && Number.isFinite(a.t);
    default:
      return false;
  }
}

addEventListener('message', async ({ data }: MessageEvent<unknown>) => {
  if (!isAsk(data)) {
    reply({ kind: 'error', message: 'The eclipse worker got a message it does not understand.' });
    return;
  }
  let sky: Sky;
  try {
    sky = await ready;
  } catch {
    return;
  }
  try {
    reply(answer(sky, data));
  } catch (e) {
    reply({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  }
});
