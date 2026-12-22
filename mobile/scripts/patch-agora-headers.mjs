// Re-applies a compile fix to react-native-agora after every `npm install`.
//
// react-native-agora 4.6.x imports two React Native headers by their bare names ("RCTBridge.h",
// "RCTFabricComponentsPlugins.h"). React Native 0.88 only exposes them under React/, so the iOS
// build fails with "'RCTBridge.h' file not found". The fix imports them as <React/...>; same headers.
// Safe to run any number of times; a file already fixed, or one that no longer has the line, is left alone.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tag = '[patch-agora-headers]';
const fixes = [
  ['ios/AgoraRtcSurfaceViewManager.mm', '#import "RCTBridge.h"', '#import <React/RCTBridge.h>'],
  ['ios/AgoraRtcSurfaceView.mm', '#import "RCTFabricComponentsPlugins.h"', '#import <React/RCTFabricComponentsPlugins.h>'],
];
for (const [rel, before, after] of fixes) {
  const file = join(root, 'node_modules/react-native-agora', rel);
  if (!existsSync(file)) { console.log(`${tag} ${rel} not installed, nothing to do`); continue; }
  const src = readFileSync(file, 'utf8');
  if (!src.includes(before)) { console.log(`${tag} ${rel} already fine`); continue; }
  writeFileSync(file, src.replace(before, after));
  console.log(`${tag} patched ${rel}`);
}
