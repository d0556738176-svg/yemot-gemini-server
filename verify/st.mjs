const M='https://main.176-97-205-41.sslip.io';
for(let i=0;i<45;i++){ const r=await fetch(M+'/deploy-status').then(r=>r.json()).catch(()=>null); const run=r?.main?.running||''; if(run.startsWith('2dd0095')){ console.log('RUNNING',run.slice(0,7),'rollback',JSON.stringify(r.main.lastRollback)); process.exit(0);} if(i%5==0) console.log('waiting, running',run.slice(0,7)); await new Promise(x=>setTimeout(x,40000)); }
console.log('not yet');
