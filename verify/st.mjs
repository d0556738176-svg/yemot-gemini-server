const E='https://ext2.176-97-205-33.sslip.io';
for(let i=0;i<20;i++){ const r=await fetch(E+'/deploy-status').catch(()=>null); if(r&&r.ok){ const j=await r.json(); if(j.ytdlpJs!==undefined){ console.log(JSON.stringify({youtubeRoute:j.youtubeRoute,ytHealth:j.ytHealth,ytdlpJs:j.ytdlpJs},null,1)); process.exit(0);} } await new Promise(x=>setTimeout(x,20000)); }
console.log('old version still');
