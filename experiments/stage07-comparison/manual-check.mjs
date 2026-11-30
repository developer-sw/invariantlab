import {manual, validate} from './core.mjs';
let pass=0;
for(let n=2;n<=100;n++){
 const out=validate(manual(n),n);
 if(out.status!=='MATCH_IN_BOUNDED_DOMAIN')throw Error('unexpected '+n);
 pass++;
}
console.log(`Manual template: ${pass}/99 valid request counts matched bounded policy (no model call).`);
console.log('One preconfigured choice plus request-count input; this is not a human timing study.');
