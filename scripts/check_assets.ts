import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export type Asset = { path: string; data?: unknown; size?: [number, number] };
type Assets = Map<string, Asset>;
type Warn = (path: string, message: string) => void;

function resourceId(value: string): string {
  return value.includes(':') ? value : `minecraft:${value}`;
}

function resourcePath(id: string, directory: string, extension: string): string {
  return id.replace(':', `/${directory}/`) + extension;
}

function modelReferences(data: unknown): string[] {
  if (Array.isArray(data)) {
    return data.flatMap(modelReferences);
  }
  if (!isObject(data)) {
    return [];
  }
  return Object.entries(data).flatMap(([key, value]) =>
    key === 'model' && typeof value === 'string' ? [value] : modelReferences(value),
  );
}

function checkModels(layer: Assets, assets: Assets, vanilla: string | undefined, sprites: Map<string, Asset>, warn: Warn): void {
  function lookup(path: string): Asset | undefined {
    const local = assets.get(path);
    if (local || !vanilla || !/^[a-z0-9_.\/-]+$/.test(path) || path.split('/').includes('..')) {
      return local;
    }
    const file = join(vanilla, path);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      return undefined;
    }
    if (!path.endsWith('.json')) {
      return { path: file };
    }
    try {
      return { path: file, data: JSON.parse(readFileSync(file, 'utf8')) };
    } catch {
      return { path: file };
    }
  }

  const external = (id: string) => !vanilla && id.startsWith('minecraft:');
  const builtin = (id: string) => id.startsWith('minecraft:builtin/');
  for (const [key, asset] of layer) {
    if (!isObject(asset.data)) {
      continue;
    }
    const match = /^([^/]+)\/(models|blockstates|items)\/(.+)\.json$/.exec(key);
    if (!match) {
      continue;
    }

    const [, namespace, directory, name] = match;
    const id = `${namespace}:${name}`;
    const refs = modelReferences(directory === 'models' ? asset.data.overrides : asset.data);
    if (directory === 'models' && typeof asset.data.parent === 'string') {
      refs.push(asset.data.parent);
    }
    for (const ref of new Set(refs.map(resourceId))) {
      if (!builtin(ref) && !external(ref) && !lookup(resourcePath(ref, 'models', '.json'))) {
        warn(asset.path, `Missing block model: ${ref}`);
      }
    }
    if (directory !== 'models') {
      continue;
    }

    const textures: Record<string, unknown> = Object.create(null);
    let elements: unknown[] | undefined;
    let unknownParent = false;
    const visited = new Set<string>();
    let current: Record<string, unknown> | undefined = asset.data;
    while (current) {
      if (isObject(current.textures)) {
        for (const [slot, value] of Object.entries(current.textures)) {
          if (!(slot in textures)) {
            textures[slot] = value;
          }
        }
      }
      if (!elements && Array.isArray(current.elements) && current.elements.length) {
        elements = current.elements;
      }
      const parent: string | undefined = typeof current.parent === 'string' ? resourceId(current.parent) : undefined;
      if (!parent || builtin(parent) || visited.has(parent)) {
        break;
      }
      visited.add(parent);
      const next: unknown = lookup(resourcePath(parent, 'models', '.json'))?.data;
      unknownParent = !isObject(next);
      current = isObject(next) ? next : undefined;
    }

    const faceRefs = (elements ?? []).flatMap((element: unknown) => {
      if (!isObject(element) || !isObject(element.faces)) {
        return [];
      }
      return Object.values(element.faces).flatMap(face =>
        isObject(face) && typeof face.texture === 'string' ? [face.texture] : [],
      );
    });
    const missing = new Set<string>();
    const unresolved = new Set<string>();
    for (const ref of [...Object.values(textures), ...faceRefs]) {
      if (typeof ref !== 'string') {
        continue;
      }
      const aliases = new Set<string>();
      let texture: unknown = ref;
      while (typeof texture === 'string' && texture.startsWith('#') && !aliases.has(texture)) {
        aliases.add(texture);
        texture = textures[texture.slice(1)];
      }
      if (typeof texture !== 'string' || texture.startsWith('#')) {
        if (!unknownParent || typeof texture === 'string') {
          unresolved.add(ref);
        }
        continue;
      }
      const textureId = resourceId(texture);
      if (!sprites.has(textureId) && !external(textureId) && !lookup(resourcePath(textureId, 'textures', '.png'))) {
        missing.add(textureId);
      }
    }
    if (missing.size) {
      warn(asset.path, `Missing textures in model ${id}: ${[...missing].join(', ')}`);
    }
    if (unresolved.size) {
      warn(asset.path, `Missing texture references in model ${id}: ${[...unresolved].join(', ')}`);
    }
  }
}

function blockSprites(assets: Assets, atlasFiles = [assets.get('minecraft/atlases/blocks.json')]): Map<string, Asset> {
  const textures = new Map<string, Asset>();
  const sprites = new Map<string, Asset>();
  for (const [key, asset] of assets) {
    const match = /^([^/]+)\/textures\/(.+)\.png$/.exec(key);
    if (match) {
      const [, namespace, name] = match;
      const id = `${namespace}:${name}`;
      textures.set(id, asset);
      if (/^(blocks?|items?)\//.test(name)) {
        sprites.set(id, asset);
      }
    }
  }

  for (const atlas of atlasFiles) {
    const data = atlas?.data;
    if (!isObject(data) || !Array.isArray(data.sources)) {
      continue;
    }
    for (const source of data.sources) {
      if (!isObject(source) || typeof source.type !== 'string') {
        continue;
      }
      switch (resourceId(source.type)) {
        case 'minecraft:directory': {
          if (typeof source.source !== 'string' || typeof source.prefix !== 'string') {
            break;
          }
          const folder = `${source.source}/`;
          for (const [id, asset] of textures) {
            const colon = id.indexOf(':');
            if (id.slice(colon + 1).startsWith(folder)) {
              sprites.set(id.slice(0, colon + 1) + source.prefix + id.slice(colon + 1 + folder.length), asset);
            }
          }
          break;
        }
        case 'minecraft:single': {
          if (typeof source.resource === 'string') {
            const id = resourceId(source.resource);
            const asset = textures.get(id);
            if (asset) {
              sprites.set(typeof source.sprite === 'string' ? resourceId(source.sprite) : id, asset);
            }
          }
          break;
        }
        case 'minecraft:filter': {
          if (!isObject(source.pattern)) {
            break;
          }
          try {
            const pattern = source.pattern;
            const namespace = new RegExp(`^(?:${pattern.namespace ?? '.*'})$`);
            const path = new RegExp(`^(?:${pattern.path ?? '.*'})$`);
            for (const id of sprites.keys()) {
              const [ns, name] = id.split(':');
              if (namespace.test(ns) && path.test(name)) {
                sprites.delete(id);
              }
            }
          } catch {
            // A Java regex may not be supported by JavaScript.
          }
          break;
        }
      }
    }
  }
  return sprites;
}

export function checkAssets(layers: Map<string, Assets>, mipLevel: number, vanilla: string | undefined, warn: Warn): void {
  const base = layers.get('') ?? new Map<string, Asset>();
  const reported = new Set<string>();
  const reportOnce: Warn = (path, message) => {
    const key = `${path}\0${message}`;
    if (!reported.has(key)) {
      reported.add(key);
      warn(path, message);
    }
  };
  for (const [name, layer] of layers) {
    const assets = name ? new Map([...base, ...layer]) : base;
    const atlasKey = 'minecraft/atlases/blocks.json';
    const atlasFiles = [base.get(atlasKey), ...(name ? [layer.get(atlasKey)] : [])];
    const sprites = blockSprites(assets, atlasFiles);
    checkModels(layer, assets, vanilla, sprites, reportOnce);
    const keys = new Map([...assets].map(([key, asset]) => [asset, key]));
    let atlasLevel = mipLevel;
    let limitingPath: string | undefined;
    for (const [id, asset] of sprites) {
      if (!asset.size) {
        continue;
      }
      let [width, height] = asset.size;
      const relativeTexture = keys.get(asset);
      const metadata = assets.get(`${relativeTexture}.mcmeta`)?.data;
      if (isObject(metadata) && isObject(metadata.animation)) {
        const frame = metadata.animation;
        const frameWidth = typeof frame.width === 'number' && Number.isInteger(frame.width) && frame.width > 0 ? frame.width : undefined;
        const frameHeight = typeof frame.height === 'number' && Number.isInteger(frame.height) && frame.height > 0 ? frame.height : undefined;
        const side = Math.min(width, height);
        width = frameWidth ?? (frameHeight === undefined ? side : width);
        height = frameHeight ?? (frameWidth === undefined ? side : height);
        if (width > asset.size[0] || height > asset.size[1]) {
          continue;
        }
      }
      const divisor = Math.min(width & -width, height & -height);
      const level = Math.log2(divisor);
      if (level < mipLevel) {
        reportOnce(asset.path, `Texture ${id} with size ${width}x${height} limits mip level from ${mipLevel} to ${level}`);
      }
      if (level < atlasLevel) {
        atlasLevel = level;
        limitingPath = asset.path;
      }
    }
    if (limitingPath) {
      reportOnce(atlasFiles.at(-1)?.path ?? atlasFiles[0]?.path ?? limitingPath,
        `minecraft:textures/atlas/blocks.png: dropping miplevel from ${mipLevel} to ${atlasLevel}, because of minimum power of two: ${2 ** atlasLevel}`);
    }
  }
}
