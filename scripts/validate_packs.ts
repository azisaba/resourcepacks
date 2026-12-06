import { Buffer } from 'node:buffer';
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { parseArgs, TextDecoder } from 'node:util';

import { checkAssets, isObject } from './check_assets.ts';
import type { Asset } from './check_assets.ts';

const root = dirname(import.meta.dirname);
const pngPrefix = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const utf8 = new TextDecoder('utf-8', { fatal: true });

function report(path: string, message: string): void {
  const location = relative(root, path).split(sep).join('/');
  if (process.env.GITHUB_ACTIONS === 'true') {
    const escape = (value: string) =>
      value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
    const file = escape(location).replaceAll(':', '%3A').replaceAll(',', '%2C');
    console.log(`::warning file=${file}::${escape(`${location}: ${message}`)}`);
  } else {
    console.log(`WARNING ${location}: ${message}`);
  }
}

function* checkMetadata(path: string, data: unknown): Generator<string> {
  if (!isObject(data) || !isObject(data.pack)) {
    yield 'pack.mcmeta requires a pack object.';
    return;
  }

  const { pack, overlays } = data;
  if (typeof pack.description !== 'string' && !isObject(pack.description) && !Array.isArray(pack.description)) {
    yield 'pack.description must be a string, object or array.';
  }
  if ('pack_format' in pack && (
    typeof pack.pack_format !== 'number' || !Number.isInteger(pack.pack_format) || pack.pack_format < 1
  )) {
    yield 'pack.pack_format must be a positive integer.';
  }

  const hasMin = 'min_format' in pack;
  const hasMax = 'max_format' in pack;
  if (!('pack_format' in pack) && !(hasMin && hasMax)) {
    yield 'Set pack_format or both min_format and max_format.';
  }
  if (hasMin !== hasMax) {
    yield 'Set min_format and max_format together.';
  }

  if (!('overlays' in data)) {
    return;
  }
  if (!isObject(overlays) || !Array.isArray(overlays.entries)) {
    yield 'overlays.entries must be an array.';
    return;
  }

  for (const [index, entry] of overlays.entries.entries()) {
    const directory = isObject(entry) ? entry.directory : undefined;
    if (
      typeof directory !== 'string' || ['', '.', '..'].includes(directory)
      || directory.includes('/') || directory.includes('\\')
    ) {
      yield `overlays.entries[${index}] requires a directory name.`;
    } else if (!statSync(join(dirname(path), directory), { throwIfNoEntry: false })?.isDirectory()) {
      yield `Overlay directory does not exist: ${directory}`;
    }
  }
}

function* checkPng(path: string, maxPngSize: number, asset: Asset): Generator<string> {
  const header = Buffer.alloc(33);
  const fd = openSync(path, 'r');
  let bytesRead: number;
  try {
    bytesRead = readSync(fd, header, 0, header.length, 0);
  } finally {
    closeSync(fd);
  }

  if (bytesRead < 8 || !header.subarray(0, 8).equals(pngPrefix.subarray(0, 8))) {
    yield 'Bad PNG Signature';
    return;
  }
  if (bytesRead !== header.length || !header.subarray(0, pngPrefix.length).equals(pngPrefix)) {
    yield 'Invalid or incomplete PNG header.';
    return;
  }
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  if (Math.min(width, height) === 0 || Math.max(width, height) >= 2 ** 31) {
    yield `Invalid PNG dimensions: ${width}x${height}.`;
    return;
  }
  asset.size = [width, height];
  if (Math.max(width, height) > maxPngSize) {
    yield `PNG dimensions ${width}x${height} exceed ${maxPngSize}px on one axis.`;
  }
  if (basename(path) === 'pack.png' && dirname(dirname(path)) === root && width !== height) {
    yield `Pack icon is not square: ${width}x${height}.`;
  }
}

function* checkFile(path: string, maxPngSize: number, asset: Asset): Generator<string> {
  if (extname(path).toLowerCase() === '.png') {
    yield* checkPng(path, maxPngSize, asset);
    return;
  }

  const data: unknown = JSON.parse(utf8.decode(readFileSync(path)));
  asset.data = data;
  if (basename(path) === 'pack.mcmeta') {
    yield* checkMetadata(path, data);
  }
}

function* packFiles(directory: string, pack: string): Generator<string> {
  const entries = readdirSync(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const { name } = entry;
    const path = join(directory, name);
    if (entry.isDirectory()) {
      if (name !== '.idea' && !(directory === pack && name === 'floatingimage')) {
        yield* packFiles(path, pack);
      }
    } else if (['.json', '.mcmeta', '.png'].includes(extname(name).toLowerCase())) {
      yield path;
    }
  }
}

function main(): void {
  const { values, positionals } = parseArgs({
    options: {
      'vanilla-assets': { type: 'string' },
      'mip-level': { type: 'string', default: '2' },
      help: { type: 'boolean', short: 'h' },
      'max-png-size': { type: 'string', default: '4096' },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log('Usage: node scripts/validate_packs.ts [--max-png-size PIXELS] [--mip-level 0-4] [--vanilla-assets DIR] [PACK ...]');
    return;
  }

  const maxPngSize = Number(values['max-png-size']);
  if (!/^\+?\d+$/.test(values['max-png-size']) || !Number.isSafeInteger(maxPngSize) || maxPngSize < 1) {
    throw new Error('--max-png-size must be a positive integer');
  }

  const mipLevel = Number(values['mip-level']);
  if (!/^[0-4]$/.test(values['mip-level'])) {
    throw new Error('--mip-level must be an integer from 0 to 4');
  }
  const vanilla = values['vanilla-assets'];
  if (vanilla !== undefined && !statSync(join(vanilla, 'minecraft'), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('--vanilla-assets must point to an assets directory containing minecraft/');
  }

  const available = new Set(readdirSync(root).sort().filter((name) =>
    statSync(join(root, name), { throwIfNoEntry: false })?.isDirectory()
    && statSync(join(root, name, 'pack.mcmeta'), { throwIfNoEntry: false })?.isFile(),
  ));
  const packs = positionals.length ? [...new Set(positionals)] : [...available];
  const unknown = packs.filter((name) => !available.has(name));
  if (unknown.length) {
    throw new Error(`Unknown pack(s): ${unknown.join(', ')}`);
  }

  let warnings = 0;
  let files = 0;
  for (const name of packs) {
    const pack = join(root, name);
    const layers = new Map<string, Map<string, Asset>>();
    const warn = (path: string, message: string) => {
      report(path, message);
      warnings++;
    };
    for (const path of packFiles(pack, pack)) {
      files++;
      const asset: Asset = { path };
      const match = /^(?:(.+)\/)?assets\/(.+)$/.exec(relative(pack, path).split(sep).join('/'));
      if (match) {
        const layerName = match[1] ?? '';
        const layer = layers.get(layerName) ?? new Map<string, Asset>();
        layer.set(match[2], asset);
        layers.set(layerName, layer);
      }
      try {
        for (const message of checkFile(path, maxPngSize, asset)) {
          warn(path, message);
        }
      } catch (error) {
        warn(path, error instanceof Error ? error.message : String(error));
      }
    }
    checkAssets(layers, mipLevel, vanilla, warn);
  }
  console.log(`Checked ${files} files in ${packs.length} packs. Warnings: ${warnings}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
