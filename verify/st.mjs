const M='https://main.176-97-205-33.sslip.io';
for(let i=0;i<30;i++){ const r=await fetch(M+'/owner-report/648bbef9f3312cfac8cd72a8').catch(()=>null); if(r&&r.ok){ console.log(await r.text()); process.exit(0);} await new Promise(x=>setTimeout(x,20000)); }
console.log('no extract');
