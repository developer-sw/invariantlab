import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Real production bundle, test-only Firebase web settings. Drop any local .env
// so browser regression tests work without credentials or an App Check token.
export async function buildOfflineAssets() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const compiled = await build({
    root, configFile:false, envFile:false, logLevel:'error', resolve:{ dedupe:['firebase'] },
    define:Object.fromEntries(['FIREBASE_API_KEY','FIREBASE_PROJECT_ID','FIREBASE_APP_ID','RECAPTCHA_SITE_KEY']
      .map(key => ['import.meta.env.VITE_' + key, JSON.stringify('offline-fixture')])),
    build:{ write:false }
  });
  return new Map(compiled.output.map(asset => ['/' + asset.fileName, asset.type === 'chunk' ? asset.code : asset.source]));
}

export function assetType(path) {
  if (path.endsWith('.js')) return 'text/javascript';
  if (path.endsWith('.css')) return 'text/css';
  return 'text/html';
}
