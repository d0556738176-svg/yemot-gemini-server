const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get=async u=>{ try{ const r=await fetch(u,{headers:{'user-agent':UA,'accept-language':'he-IL,he'},redirect:'follow',signal:AbortSignal.timeout(25000)}); return {s:r.status,u:r.url,t:await r.text()}; }catch(e){ return {s:0,t:'',e:String(e.message||e)}; } };
const yt={kikar:'UCKK1JzwJzAVVJToQ4ezjDtg','14':'UCKEImtWikw9usC1pl_9m1nQ',arutz7:'UCdURFUatW3GUF_0k1F0tcxA',kan:'UC_HwfTAcjBESKZRJq6BTCpg','13':'UCvQmPpU20hw1Trss_CVwaew',i24:'UCisowXt5wZkp2sR3rFh9lnQ','12':'UCr2-QsbpVwSd_ksP3gh3ciQ',ch16:'UCUcFbtePM7kExCfzYhJVisg'};
const sites={kikar:['https://www.kikar.co.il/videos','https://www.kikar.co.il/videos/davar-rishon/israel-storm-rain-warning'],
 '14':['https://www.c14.co.il/','https://www.c14.co.il/feed','https://www.now14.co.il/','https://www.now14.co.il/feed/'],
 arutz7:['https://www.inn.co.il/','https://www.inn.co.il/Rss.aspx','https://www.inn.co.il/video'],
 kan:['https://www.kan.org.il/content/kan-news/','https://www.kan.org.il/lobby/kan-news/'],
 '13':['https://13tv.co.il/news/','https://13tv.co.il/'],
 i24:['https://www.i24news.co.il/','https://www.i24news.co.il/videos'],
 '12':['https://www.mako.co.il/news-videos','https://rcs.mako.co.il/rss/news-israel.xml'],
 ch16:[]};
const day=Date.now()-24*3600e3;
for(const [k,id] of Object.entries(yt)){
  const f=await get('https://www.youtube.com/feeds/videos.xml?channel_id='+id);
  const pubs=[...f.t.matchAll(/<entry>[\s\S]*?<published>([^<]+)<\/published>[\s\S]*?<\/entry>/g)].map(m=>Date.parse(m[1]));
  const shorts=(f.t.match(/youtube\.com\/shorts\//g)||[]).length;
  console.log('YT',k,'status',f.s,'uploads last 24h:',pubs.filter(p=>p>day).length,'of',pubs.length,'in feed; shorts in feed:',shorts,'newest:',pubs.length?new Date(Math.max(...pubs)).toISOString():'-');
}
const scan=t=>{ const c=re=>(t.match(re)||[]).length; return {ytEmbed:c(/youtube(?:-nocookie)?\.com\/embed\//g),ytId:c(/(?:youtube\.com\/watch\?v=|youtu\.be\/)/g),mp4:c(/https?:[^"'\s<>]+?\.mp4/g),m3u8:c(/https?:[^"'\s<>]+?\.m3u8/g),kaltura:c(/kaltura/gi),jw:c(/jwplayer|jwpcdn|cdn\.jwplayer/gi),bright:c(/brightcove/gi),vimeo:c(/vimeo/gi),rss:[...t.matchAll(/<link[^>]+application\/rss\+xml[^>]+>/g)].map(m=>(m[0].match(/href="([^"]+)"/)||[])[1]).slice(0,4)}; };
for(const [k,list] of Object.entries(sites)) for(const u of list){
  const r=await get(u); const s=scan(r.t);
  const hosts=[...new Set([...r.t.matchAll(/https?:\/\/([a-z0-9.-]+)\/[^"'\s<>]*?\.(?:mp4|m3u8)/gi)].map(m=>m[1]))].slice(0,5);
  const items=(r.t.match(/<item>/g)||[]).length;
  console.log('SITE',k,u,'->',r.s,(r.u||'').slice(0,60),'len',r.t.length,JSON.stringify(s),'mediaHosts',hosts.join(','),'rssItems',items,r.e||'');
  // first 3 article links with video words
  if(/videos|\/$/.test(u)&&r.t){ const links=[...new Set([...r.t.matchAll(/href="(https?:\/\/[^"]+|\/[^"]+)"/g)].map(m=>m[1]).filter(x=>/video|vod|clip|item|news\//i.test(x)&&x.length>25))].slice(0,3);
    for(const l of links){ const full=l.startsWith('http')?l:new URL(l,r.u||u).href; const a=await get(full); const sa=scan(a.t); const ah=[...new Set([...a.t.matchAll(/https?:\/\/([a-z0-9.-]+)\/[^"'\s<>]*?\.(?:mp4|m3u8)/gi)].map(m=>m[1]))].slice(0,4);
      console.log('   ART',full.slice(0,110),a.s,JSON.stringify({...sa,rss:undefined}),ah.join(',')); } }
}
