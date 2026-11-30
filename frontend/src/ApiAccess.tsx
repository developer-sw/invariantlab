import { useRef, useState, useSyncExternalStore } from 'react';
import { connectOperator, currentAccess, deployment, forgetOperator, subscribeAccess } from './api';
import './api-access.css';

export const useApiAccess = () => useSyncExternalStore(subscribeAccess,currentAccess);

export function ApiAccess() {
  const access = useApiAccess();
  const input = useRef<HTMLInputElement>(null);
  const [invalid,setInvalid] = useState(false);
  if (deployment.kind === 'same-origin') return null;
  if (deployment.kind === 'hosting-preview') return <section className="api-access" aria-label="Public preview"><h2>Public preview</h2>
    <p>Explore the guides and recorded evidence. Live model and database actions require a configured verification API and an operator credential.</p></section>;
  if (deployment.kind === 'invalid') return <div role="alert" className="api-access">The verification API configuration is invalid. Contact the deployment operator.</div>;
  function connect() {
    if (!input.current) return;
    const accepted = connectOperator(input.current.value);
    input.current.value = '';
    setInvalid(!accepted);
  }
  return <section className="api-access" aria-label="Render API connection"><h2>Operator API access</h2>
    <p>Destination <strong>{deployment.origin}</strong>. Enter the operator credential for this page. It is held in memory until you leave or disconnect.</p>
    <div className="access-controls"><label>Operator credential<input type="password" ref={input} autoComplete="off" spellCheck={false} autoCapitalize="none"
      onKeyDown={e=>{ if (e.key === 'Enter') {e.preventDefault();connect();} }}/></label>
      <button type="button" onClick={connect}>{access.ready ? 'Replace credential' : 'Connect to Render API'}</button>
      {access.ready && <button type="button" onClick={()=>{forgetOperator();setInvalid(false);}}>Disconnect</button>}</div>
    {(invalid || access.rejected) && <p role="alert">{invalid ? 'Enter a valid operator credential.' : 'Credential rejected. Enter it again to reconnect.'}</p>}
  </section>;
}
