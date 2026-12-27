import {spawn} from 'node:child_process';
const tests=['receivables-v21-partial-route-record','receivables-v21-partial-route-ui','route-management-retry','route-upload-reconnect','route-cross-device-sync','route-publication-recovery','route-immediate-atomic-ui','route-server-clock','route-clock-atomic-db','receivables-v21-route-publication-fast','receivables-v21-route-publication-confirmation-db','route-elapsed-time-test'];
for(const test of tests){
 for(const extra of test==='route-upload-reconnect'?[[],['--lost-ack'],['--late-error']]:[[]]){
 const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['tests/'+test+'.mjs',...extra],{stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',resolve)});
 if(code!==0)process.exit(code??1);
}

}
