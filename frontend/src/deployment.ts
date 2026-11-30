export type Deployment = {kind:'same-origin'} | {kind:'hosting-preview'} | {kind:'render',origin:string} | {kind:'invalid'};

export function parseApiOrigin(value:unknown,hostname:string):Deployment {
  if (value === undefined || value === '') return {kind:/(?:^|\.)(?:web\.app|firebaseapp\.com)$/.test(hostname) ? 'hosting-preview' : 'same-origin'};
  if (typeof value !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/.test(value)) return {kind:'invalid'};
  return {kind:'render',origin:value};
}

export function isApiRoute(path:string, post:boolean) {
  if (post && ['intents/compile','specs/validate','runs'].includes(path)) return true;
  if (!post && path === 'scenarios') return true;
  const run = /^runs\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(\/report|\/cancel)?$/.exec(path);
  return Boolean(run && (post ? run[1] === '/cancel' : run[1] !== '/cancel'));
}

export const validBearer = (value:string) => /^[A-Za-z0-9._~+/=-]{32,128}$/.test(value);

const appCheckCodes = new Set(['appCheck/fetch-network-error','appCheck/fetch-status-error','appCheck/fetch-parse-error','appCheck/throttled','appCheck/recaptcha-error']);
export function knownAppCheckCode(error:unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof code === 'string' && appCheckCodes.has(code) ? code : null;
}
