import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';

export interface KnowledgeSettings {
  dataDir: string;
  dbPath: string;
}

export interface TradeSettings {
  baseUrl: string;
  realm: string;
  poesessid: string | null;
  dataDir: string;
  userDataDir: string;
  dictCacheDir: string;
  dictDbPath: string;
  seedDictCacheDir: string;
  seedDictDbPath: string;
  httpCacheDbPath: string;
  dictTtlSeconds: number;
  searchCacheTtlSeconds: number;
  fetchCacheTtlSeconds: number;
  minRequestIntervalSeconds: number;
  maxFetchItems: number;
  maxAutoWaitSeconds: number;
  requestTimeoutMs: number;
  safetyBufferSeconds: number;
  userAgent: string;
}

export function resolvePoe2DataDir(): string {
  const candidates = [
    resolve(app.getAppPath(), 'data'),
    resolve(process.cwd(), 'data'),
    resolve(process.resourcesPath || '', 'data'),
  ];
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'poe2_knowledge.sqlite'))) {
      return dir;
    }
  }
  return resolve(app.getAppPath(), 'data');
}

export function buildKnowledgeSettings(dataDir?: string): KnowledgeSettings {
  const dir = dataDir ?? resolvePoe2DataDir();
  return {
    dataDir: dir,
    dbPath: join(dir, 'poe2_knowledge.sqlite'),
  };
}

export function buildTradeSettings(poesessid?: string | null, dataDir?: string): TradeSettings {
  const dir = dataDir ?? resolvePoe2DataDir();
  const userDataDir = app.getPath('userData');
  const userDictDb = join(userDataDir, 'trade2_dict.sqlite');
  const staticDictDb = join(dir, 'trade2_dict.sqlite');
  const userDictCache = join(userDataDir, 'trade2_cache');
  const staticDictCache = join(dir, 'trade2_cache');

  return {
    baseUrl: 'https://poe.game.qq.com',
    realm: 'poe2',
    poesessid: poesessid?.trim() || null,
    dataDir: dir,
    userDataDir,
    dictCacheDir: userDictCache,
    dictDbPath: userDictDb,
    seedDictCacheDir: staticDictCache,
    seedDictDbPath: staticDictDb,
    httpCacheDbPath: join(userDataDir, 'trade2_http_cache.sqlite'),
    dictTtlSeconds: 86_400,
    searchCacheTtlSeconds: 120,
    fetchCacheTtlSeconds: 180,
    minRequestIntervalSeconds: 1.5,
    maxFetchItems: 20,
    maxAutoWaitSeconds: 15,
    requestTimeoutMs: 20_000,
    safetyBufferSeconds: 1.0,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
}
