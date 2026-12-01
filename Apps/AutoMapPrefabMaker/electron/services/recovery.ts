import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectFile, RecoveryEntry } from '../../src/shared/types';
import { atomicWrite, readProject, serializeProject } from './projects';

export const MAX_RECOVERIES = 20;
export const MAX_RECOVERY_BYTES = 400 * 1024 * 1024;
/** The single file every earlier version wrote. It stays readable as an ordinary entry. */
const LEGACY = 'latest';
const suffix = '.baekho.json';
const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id);

/** One recovery copy per edited map, so working on another map never replaces it. */
export class RecoveryStore {
  private work: Promise<unknown> = Promise.resolve();
  constructor(private readonly directory: string) {}

  /** Writes and removals run in order: a save that finishes late can never bring a removed copy back. */
  private queue<T>(action: () => Promise<T>): Promise<T> {
    const pending = this.work.catch(() => undefined).then(action);
    this.work = pending;
    return pending;
  }
  private file(id: string) { return path.join(this.directory, (id === LEGACY ? LEGACY : `map-${id}`) + suffix); }
  private meta(id: string) { return path.join(this.directory, `map-${id}.meta.json`); }
  private check(id: unknown): string {
    if (!validId(id)) throw new Error('복구 사본의 이름이 잘못됐습니다.');
    return id;
  }

  save(value: unknown, id: unknown = LEGACY): Promise<void> {
    const target = this.check(id), serialized = serializeProject(value), map = (value as ProjectFile).map;
    return this.queue(async () => {
      await mkdir(this.directory, { recursive: true });
      await atomicWrite(this.file(target), serialized);
      if (target !== LEGACY) await atomicWrite(this.meta(target), JSON.stringify({ name: map.name, width: map.width, height: map.height }));
      await this.prune(target);
    });
  }

  private async stored(): Promise<{ id: string; savedAt: number; bytes: number }[]> {
    let names: string[];
    try { names = await readdir(this.directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const found = await Promise.all(names.map(async name => {
      if (!name.endsWith(suffix) || name.startsWith('.')) return undefined;
      const base = name.slice(0, -suffix.length), id = base === LEGACY ? LEGACY : base.startsWith('map-') ? base.slice(4) : '';
      if (!validId(id) || id === LEGACY && base !== LEGACY) return undefined;
      try { const info = await stat(path.join(this.directory, name)); return info.isFile() ? { id, savedAt: info.mtimeMs, bytes: info.size } : undefined; } catch { return undefined; }
    }));
    return found.filter(item => item !== undefined).sort((a, b) => b.savedAt - a.savedAt);
  }

  /** The copy that was just written is never the one given up. */
  private async prune(keep: string): Promise<void> {
    const items = await this.stored(), ordered = [...items.filter(item => item.id === keep), ...items.filter(item => item.id !== keep)];
    let bytes = 0;
    for (const [index, item] of ordered.entries()) {
      bytes += item.bytes;
      if (index > 0 && (index >= MAX_RECOVERIES || bytes > MAX_RECOVERY_BYTES)) await this.erase(item.id);
    }
  }
  private async erase(id: string): Promise<void> {
    for (const file of id === LEGACY ? [this.file(id)] : [this.file(id), this.meta(id)])
      await unlink(file).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
  }

  list(): Promise<RecoveryEntry[]> {
    return this.queue(async () => Promise.all((await this.stored()).map(async ({ id, savedAt }): Promise<RecoveryEntry> => {
      try {
        const meta = JSON.parse(await readFile(this.meta(id), 'utf8'));
        if (typeof meta?.name === 'string' && Number.isInteger(meta.width) && Number.isInteger(meta.height)) return { id, savedAt, name: meta.name.slice(0, 80), width: meta.width, height: meta.height };
      } catch { /* Older copies and lost notes are read from the map itself. */ }
      try { const { map } = await readProject(this.file(id)); return { id, savedAt, name: map.name, width: map.width, height: map.height }; }
      catch { return { id, savedAt, name: '읽을 수 없는 사본', width: 0, height: 0, unreadable: true }; }
    })));
  }

  /** Without an id: the newest copy that can be read. */
  load(id?: unknown): Promise<ProjectFile | null> {
    return this.queue(async () => {
      if (id !== undefined && id !== null) {
        try { return await readProject(this.file(this.check(id))); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
      }
      let failure: unknown;
      for (const item of await this.stored()) try { return await readProject(this.file(item.id)); } catch (error) { failure ??= error; }
      if (failure !== undefined) throw failure;
      return null;
    });
  }

  remove(id: unknown): Promise<void> {
    const target = this.check(id);
    return this.queue(() => this.erase(target));
  }
}
