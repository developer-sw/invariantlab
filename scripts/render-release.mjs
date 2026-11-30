import { pathToFileURL } from 'node:url';

// Deployment destinations come from the operator's environment, never from an export.
export function releaseOrigins(settings) {
  const api = settings.INVARIANTLAB_RENDER_API_ORIGIN;
  const hosting = settings.INVARIANTLAB_HOSTING_ORIGIN;
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/.test(api ?? ''))
    throw new Error('Set INVARIANTLAB_RENDER_API_ORIGIN to the exact HTTPS origin shown by Render.');
  if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.web\.app$/.test(hosting ?? ''))
    throw new Error('Set INVARIANTLAB_HOSTING_ORIGIN to the registered default Hosting HTTPS origin.');
  return {api,hosting};
}

export async function checkRenderAccess({api,hosting}) {
  const request = (path, init) => fetch(api + path, {
    redirect:'error', signal:AbortSignal.timeout(90000), ...init
  });
  const health = await request('/healthz', {});
  if (health.status !== 200 || (await health.text()) !== '')
    throw new Error('Render readiness probe failed.');
  const catalog = await request('/api/scenarios', {headers:{Origin:hosting}});
  if (catalog.status !== 401 || catalog.headers.get('access-control-allow-origin') !== hosting)
    throw new Error('The API must require operator authentication from the registered origin.');
  await catalog.body?.cancel();
  const preflight = await request('/api/scenarios', {method:'OPTIONS',headers:{
    Origin:hosting, 'Access-Control-Request-Method':'GET', 'Access-Control-Request-Headers':'authorization'
  }});
  const allowedHeaders = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(',').map(item=>item.trim());
  if (preflight.status !== 204 || preflight.headers.get('access-control-allow-origin') !== hosting ||
      !allowedHeaders.includes('authorization') || preflight.headers.get('access-control-allow-credentials') === 'true')
    throw new Error('The registered Hosting origin failed the operator preflight.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkRenderAccess(releaseOrigins(process.env));
    console.log('Render readiness, operator challenge and Hosting preflight verified.');
  } catch (error) {
    console.error('Render release check failed. ' + error.message);
    process.exitCode = 1;
  }
}
