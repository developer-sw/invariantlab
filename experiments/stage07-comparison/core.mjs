export const facts = 'EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE';
export const fields = ['COMMITTED','SUCCESSES','REMAINING','SLOT_MATCH','WINNER_MATCH'];
const exact = ['1','1','0','true','true'];
function check(ok, msg) { if (!ok) throw new Error(msg); }
function keys(o, list) { return o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).length===list.length && list.every(k=>Object.hasOwn(o,k)); }
export function selectMode({classification, consent, requested}) {
  check(['LOCAL','HYBRID','CLOUD'].includes(requested),'Unknown requested mode');
  if (requested==='LOCAL') return 'ONLY_ON_DEVICE';
  check(classification==='PUBLIC_SYNTHETIC' && consent===true,'Cloud not approved; use LOCAL');
  return requested==='HYBRID'?'PREFER_ON_DEVICE':'ONLY_IN_CLOUD';
}
export function verifySource(mode, source) {
  check(['ON_DEVICE','IN_CLOUD'].includes(source),'Missing or unknown inference source');
  check(mode!=='ONLY_ON_DEVICE'||source==='ON_DEVICE','Unexpected cloud source');
  check(mode!=='ONLY_IN_CLOUD'||source==='IN_CLOUD','Unexpected local source');
}
export function validate(raw, approvedRequests) {
  check(typeof raw==='string' && raw.length<=4096,'Invalid output size');
  const p=JSON.parse(raw);
  check(keys(p,['status','parallelRequests','assertions']),'Unexpected response fields');
  check(['READY','NEEDS_CLARIFICATION','UNSUPPORTED'].includes(p.status),'Unknown status');
  if(p.status!=='READY') return {status:p.status};
  check(Number.isInteger(approvedRequests)&&approvedRequests>=2&&approvedRequests<=100,'Invalid approved request count');
  check(p.parallelRequests===approvedRequests,'Run configuration mismatch');
  check(Array.isArray(p.assertions)&&p.assertions.length>=1&&p.assertions.length<=5,'Invalid assertion count');
  const seen=new Set();
  for(const a of p.assertions){
    check(keys(a,['field','op','value']),'Unexpected assertion fields');
    check(fields.includes(a.field)&&!seen.has(a.field),'Unknown or duplicate field'); seen.add(a.field);
    check(['EQ','LE','GE'].includes(a.op),'Unsupported operator');
    const bool=fields.indexOf(a.field)>=3;
    check(typeof a.value==='string' && (bool ? a.op==='EQ'&&['true','false'].includes(a.value) : /^(0|[1-9][0-9]{0,2})$/.test(a.value)&&Number(a.value)<=100),'Invalid value or type');
  }
  const dsl=`version=1\nscenario=BOOKING\nparallelRequests=${p.parallelRequests}\nrequires=${facts}\n`+p.assertions.map(a=>`assert=${a.field} ${a.op} ${a.value}\n`).join('');
  // This is only a bounded, predefined booking policy comparison, not a general oracle.
  let falseAccept=0,falseReject=0,witness=null;
  for(let c=0;c<=3;c++)for(let s=0;s<=3;s++)for(let r=-1;r<=2;r++)for(const slot of [false,true])for(const winner of [false,true]){
    const v=[c,s,r,slot,winner]; const expected=c===1&&s===1&&r===0&&slot&&winner;
    const got=p.assertions.every(a=>{const x=v[fields.indexOf(a.field)];const y=typeof x==='boolean'?a.value==='true':Number(a.value);return a.op==='EQ'?x===y:a.op==='LE'?x<=y:x>=y;});
    if(got&&!expected){falseAccept++;witness??=v;} if(!got&&expected){falseReject++;witness??=v;}
  }
  return {status:falseAccept||falseReject?'REJECTED_ORACLE':'MATCH_IN_BOUNDED_DOMAIN',falseAccept,falseReject,witness,dsl};
}
export function manual(approvedRequests){return JSON.stringify({status:'READY',parallelRequests:approvedRequests,assertions:fields.map((field,i)=>({field,op:'EQ',value:exact[i]}))});}
