import { execSync } from 'node:child_process';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';
const get=async u=>(await fetch(u,{headers:{'user-agent':UA}})).text();
const dec=s=>s.replace(/\\u002F/gi,'/').replace(/\\\//g,'/').replace(/&amp;/g,'&');
const page=dec(await get('https://www.kikar.co.il/videos'));
const links=[...new Set([...page.matchAll(/href="(\/videos\/[^"\/]+\/[^"]+)"/g)].map(m=>m[1]))];
console.log('links',links.length, links.slice(0,3));
const cats=[...new Set([...page.matchAll(/href="(\/videos\/[^"\/]+)"/g)].map(m=>m[1]))]; console.log('cats',cats.join(' '));
for(const l of links.slice(0,3)){
  const t=dec(await get('https://www.kikar.co.il'+l));
  const urls=[...new Set([...t.matchAll(/https:\/\/[^"'\s<>\\)]+?\.(?:mp4|m3u8)(?:\?[^"'\s<>\\)]*)?/gi)].map(m=>m[0]))];
  console.log('\nPAGE',l); urls.forEach(u=>console.log('  ',u));
  for(const k of ['uploadDate','datePublished','dateCreated','publishDate','createdAt','"date"']){ const m=t.match(new RegExp('"?'+k.replace(/"/g,'')+'"?\\s*:\\s*"([^"]{8,40})"')); if(m) console.log('  ',k,m[1]); }
  const ttl=(t.match(/<meta property="og:title" content="([^"]+)"/)||[])[1]; console.log('  title',ttl);
  for(const u of urls.slice(0,3)){ try{ console.log('   probe',u.slice(-40),execSync(`ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name,width,height -of compact "${u}" 2>&1 | head -4`,{timeout:60000}).toString()); }catch(e){ console.log('   probe err',String(e.stdout||e.message).slice(0,200)); } }
}
