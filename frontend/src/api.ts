import type { ScenarioId } from './rules';
import { isApiRoute, parseApiOrigin, validBearer } from './deployment';

export type Scenario = { id: ScenarioId, label: string };
export type Validation = { status: string, falseAccept: number, falseReject: number, witness: unknown, dsl: string | null,
  comparedStates: number, policyVersion: string };
export type CompiledIntent = { status:string, candidate:string|null, validation:Validation|null };
export type Run = {
  id: string, state: string, scenario?: ScenarioId, verdict?: string | null, error?: string | null,
  observation?: Record<string, unknown> | null
};
export const terminal = (state: string) => ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(state);

export const deployment = parseApiOrigin(import.meta.env.VITE_INVARIANTLAB_RENDER_API_ORIGIN,location.hostname);
let credential = '';
let accessController = new AbortController();
let access = {ready:deployment.kind === 'same-origin',authenticated:deployment.kind === 'same-origin',rejected:false,revision:0};
const accessListeners = new Set<()=>void>();
export const currentAccess = () => access;
export const apiSessionSignal = () => accessController.signal;
export function subscribeAccess(listener:()=>void) { accessListeners.add(listener); return () => {accessListeners.delete(listener);}; }
function changeAccess(next:string,rejected:boolean) {
  accessController.abort();
  accessController = new AbortController();
  credential = next;
  access = {ready:credential.length > 0,authenticated:false,rejected,revision:access.revision + 1};
  for (const listener of accessListeners) listener();
}
export function connectOperator(value:string) {
  if (deployment.kind !== 'render' || !validBearer(value)) return false;
  changeAccess(value,false); return true;
}
export function forgetOperator() { if (deployment.kind === 'render') changeAccess('',false); }
if (deployment.kind === 'render') window.addEventListener('pagehide',forgetOperator);

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const post = body !== undefined;
  if (deployment.kind === 'invalid') throw Error('The verification API deployment settings are invalid.');
  if (deployment.kind === 'hosting-preview') throw Error('The public preview has no verification API configured.');
  if (!isApiRoute(path,post)) throw Error('Unknown verification API operation.');
  const remote = deployment.kind === 'render';
  if (remote && !credential) throw Error('Enter an operator credential before contacting the Render API.');
  if (remote && path !== 'scenarios' && !access.authenticated) throw Error('Verify the operator credential before starting a verification request.');
  const revision = access.revision;
  const headers:Record<string,string> = {Accept:'application/json'};
  if (post) headers['Content-Type'] = 'application/json';
  if (remote) headers.Authorization = 'Bearer ' + credential;
  let response:Response;
  try {
    response = await fetch((deployment.kind === 'render' ? deployment.origin : '') + '/api/' + path, {
      method:post ? 'POST' : 'GET',signal:remote ? (signal ? AbortSignal.any([signal,accessController.signal]) : accessController.signal) : signal,
      cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      mode:remote ? 'cors' : 'same-origin',credentials:remote ? 'omit' : 'same-origin',headers,
      ...(post ? {body:JSON.stringify(body)} : {})
    });
  } catch {
    if (signal?.aborted) throw Error('API request stopped.');
    throw Error(remote ? 'The Render API could not be reached. Check its availability and the allowed Hosting origin.' : 'The verification API could not be reached.');
  }
  if (remote) {
    if (revision !== access.revision) throw Error('The operator credential changed during the request.');
    if (response.status === 401) { changeAccess('',true); throw Error('The Render API rejected the operator credential.'); }
    if (response.status === 403) throw Error('The Render API refused this Hosting origin or operation.');
    if (!response.ok) throw Error('The Render API rejected the request (HTTP ' + response.status + ').');
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw Error(remote ? 'The Render API returned an unreadable response.' : 'This address did not return a verification API response. Check that Spring and the workbench are served together.');
  }
  let result;
  try { result = await response.json(); } catch { throw Error('The verification API returned invalid JSON.'); }
  if (remote && revision !== access.revision) throw Error('The operator credential changed during the request.');
  if (remote && JSON.stringify(result).includes(credential)) throw Error('The verification API returned a protected credential field.');
  if (remote && path === 'scenarios') {
    if (!Array.isArray(result) || !['BOOKING','POINTS'].every(id=>result.some(row=>row?.id===id && typeof row.label==='string'))) {
      throw Error('The Render API returned an invalid scenario catalog.');
    }
    if (!access.authenticated) {
      access = {...access,authenticated:true};
      for (const listener of accessListeners) listener();
    }
  }
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'API request failed (HTTP ' + response.status + ').');
  return result as T;
}

export function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
