import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAKE_IDS } from '@shipsim/sim-core/protocol/wire';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { Gateway } from './Gateway.js';
import { DEFAULT_MP_TIME_SCALE, ShardWorker } from './ShardWorker.js';

function resolveBathymetryRoot(): string {
  const fromCwd = resolve(process.cwd(), 'public/data/bathymetry');
  if (existsSync(fromCwd)) return fromCwd;
  const here = dirname(fileURLToPath(import.meta.url));
  const fromPkg = resolve(here, '../../../public/data/bathymetry');
  if (existsSync(fromPkg)) return fromPkg;
  return fromCwd;
}

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';
const rawTimeScale = process.env.TIME_SCALE ? Number(process.env.TIME_SCALE) : DEFAULT_MP_TIME_SCALE;
const timeScale = Number.isFinite(rawTimeScale) && rawTimeScale >= 1 ? Math.round(rawTimeScale) : DEFAULT_MP_TIME_SCALE;

const requestedLakes = process.env.LAKES
  ? process.env.LAKES.split(',')
      .map((s) => s.trim())
      .filter((s): s is LakeId => LAKE_IDS.includes(s as LakeId))
  : [...LAKE_IDS];

const activeLakes: LakeId[] = requestedLakes.length > 0 ? requestedLakes : ['stclair'];
const dataRoot = resolveBathymetryRoot();

async function main(): Promise<void> {
  const gateway = new Gateway({ port, host });
  const shards: ShardWorker[] = [];

  for (const lake of activeLakes) {
    const shard = new ShardWorker({ lake, dataRoot, timeScale });
    await shard.init();
    shard.start();
    gateway.registerShard(lake, shard);
    shards.push(shard);
  }

  const boundPort = await gateway.start();
  console.log(
    `[shipsim-server] Listening on ws://${host === '0.0.0.0' ? 'localhost' : host}:${boundPort} (${timeScale}x time, shards: ${activeLakes.join(', ')})`,
  );

  const shutdown = async (signal: string) => {
    console.log(`[shipsim-server] Received ${signal}, shutting down...`);
    for (const shard of shards) {
      shard.stop();
    }
    await gateway.stop();
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void main().catch((err) => {
  console.error('[shipsim-server] Fatal startup error:', err);
  process.exit(1);
});
