import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as W from './branch2-web-flow.js';

// Run the actual webFlow handler with phone/storage/download boundaries mocked.
// No production server startup, credentials, call or media download is involved.
const source = await fs.readFile(new URL('./server.js', import.meta.url), 'utf8');
const start = source.indexOf('  async function webFlow(mode) {');
// 7.12: webFlow ends where the next handler function begins (other code was added between it and playSelected).
const end = source.indexOf('\n  async function ', start + 10);
assert.ok(start >= 0 && end > start);
const body = source.slice(start, end)
  .replace("await import('./branch2-web-flow.js')", 'deps.W')
  .replace("await import('./web-media.js')", 'deps.media')
  .replace("await import('./branch2-search-history.js')", 'deps.history');
const run = new Function('deps', `
 const spokenItems=t=>[{type:'text',data:t}]; const {call,callerPhone,branch2Store,sanitizeForYemot,playSelected,startYouTubeVideoJob,videoStartGate,liveListen,youtubeLengths}=deps;
 let tapNo=0;
 const console={info(){},warn(){}};
 class ExitError extends Error{}
 const isCallerHangupError=()=>false;
 ${body}
 return webFlow({q:'test episode'});
`);

function harness(keys, choice, { hasVideo = true } = {}) {
  const reads=[], audio=[], video=[];
  const items=Array.from({length:45},(_,i)=>({ id:'w'+String(i).padStart(10,'0'),title:'Result '+(i+1),site:'example.com',hasVideo,durationSec:60 }));
  const deps={W,callerPhone:'0000000000',branch2Store:{},sanitizeForYemot:x=>x,
    media:{searchWebMedia:async()=>({items,youtube:[]})},history:{addToHistory:async()=>{}},
    call:{read:async(messages,_type,opts)=>{
      const text=messages.map(x=>x.data).join(' '); reads.push({text,opts});
      if(text.includes('לבחירה הקש את מספר התוצאה')) return keys.shift()||'*';
      if(text.includes('להשמעה ולשמירה בתיקיית אודיו')) return choice;
      if(text.includes('להוספת כתובית בעברית')) return '2';
      return 'None';
    }},playSelected:async(_call,it)=>{audio.push(it);return 'played';},startYouTubeVideoJob:it=>{video.push(it);return {status:'running'};},
    videoStartGate:async()=>{throw Error('web result must not enter paid YouTube gate');},liveListen:async()=>({}),youtubeLengths:async()=>{}
  };
  return {deps,reads,audio,video};
}

test('9 results per page, 0 shows 10-18, selecting 10 invokes audio pipeline', async()=>{
  const h=harness(['0','10'],'1');const r=await run(h.deps);
  assert.equal(r.play,'played');assert.equal(h.audio[0].title,'Result 10');
  const pages=h.reads.filter(x=>x.text.includes('לבחירה הקש את מספר התוצאה'));
  assert.ok(pages[0].text.includes('9, Result 9,'));assert.ok(!pages[0].text.includes('10, Result 10,'));
  assert.ok(pages[1].text.includes('10, Result 10,'));assert.ok(pages[1].text.includes('18, Result 18,'));assert.ok(!pages[1].text.includes('19, Result 19,'));
  assert.equal(pages[0].opts.max_digits,3); // 23.12: 0 0 0 for a new search
});

test('two-digit choice and video option invoke existing video job', async()=>{
  const h=harness(['12','*'],'2');await run(h.deps);
  assert.equal(h.video.length,1);assert.equal(h.video[0].title,'Result 12');assert.equal(h.video[0].subtitles,false);assert.equal(h.audio.length,0);
});

test('audio-only result never offers or starts video',async()=>{
  const h=harness(['1','*'],'2',{hasVideo:false});await run(h.deps);
  const confirmation=h.reads.find(x=>x.text.includes('להשמעה ולשמירה בתיקיית אודיו'));
  assert.ok(!confirmation.text.includes('להורדת הסרטון'));assert.equal(h.video.length,0);
});

test('23.12: 000 requests a new search without starting any download',async()=>{
  const h=harness(['000'],'1');assert.deepEqual(await run(h.deps),{});assert.equal(h.audio.length+h.video.length,0);
});

test('23.12: 00 goes back to the previous results',async()=>{
  const h=harness(['0','00','*'],'1');await run(h.deps);
  const pages=h.reads.filter(x=>x.text.includes('לבחירה הקש את מספר התוצאה'));
  assert.ok(pages[1].text.includes('10, Result 10,')); assert.ok(pages[2].text.includes('1, Result 1,')&&pages[2].text.includes('התוצאות הקודמות'));
});

test('23.12: at the end of the list, 0 searches again for more - the unchecked links first, then the next pages, without limit',async()=>{
  const h=harness(['0','0','0','*'],'1');
  const calls=[];
  h.deps.media.searchWebMedia=async(q,o)=>{ calls.push({candidates:!!o.candidates,page:o.page||1,skip:o.skip.size});
    const n=calls.length, items=Array.from({length:9},(_,i)=>({id:'r'+n+'_'+i,title:'Round '+n+' item '+(i+1),site:'example.com',hasVideo:true,durationSec:60}));
    return {items,youtube:[],rest:n===1?[{url:'https://x/1'}]:[],checkedUrls:['https://c/'+n],candidates:10}; };
  await run(h.deps);
  assert.deepEqual(calls.map(c=>[c.candidates,c.page]),[[false,1],[true,1],[false,2],[false,3]]);
  assert.ok(calls[3].skip>=3);
  const pages=h.reads.filter(x=>x.text.includes('לבחירה הקש את מספר התוצאה'));
  assert.ok(pages[1].text.includes('10, Round 2 item 1,') && pages[1].text.includes('נמצאו עוד 9 תוצאות'));
  assert.ok(pages[3].text.includes('28, Round 4 item 1,'));
});

test('23.12: nothing found in the first two minutes -> it goes on by itself; never "the media check did not finish"',async()=>{
  const h=harness(['*'],'1');
  let n=0;
  h.deps.media.searchWebMedia=async()=>{ n++; return n<3?{items:[],youtube:[],unavailable:[{reason:'timeout'}],rest:[{url:'https://x/'+n}],checkedUrls:[],candidates:5}:{items:[{id:'w1',title:'Found',site:'prog.co.il',hasVideo:false}],youtube:[],rest:[],candidates:5}; };
  await run(h.deps);
  assert.equal(n,3);
  assert.ok(h.reads.every(x=>!x.text.includes('בדיקת המדיה לא הסתיימה')));
  assert.ok(h.reads.some(x=>x.text.includes('1, Found, מאתר פרוג')));
});

test('23.12: "דוד גדסי בפרוג" searches Prog only',async()=>{
  const h=harness(['*'],'1'); let got=null;
  h.deps.media.searchWebMedia=async(q,o)=>{ got=o.onlySite; return {items:[{id:'w1',title:'x',site:'prog.co.il'}],youtube:[],rest:[]}; };
  const body2=body; // same handler, other words
  const run2=new Function('deps', run.toString().match(/\{([\s\S]*)\}$/)[1].replace("webFlow({q:'test episode'})","webFlow({q:'דוד גדסי בפרוג'})"));
  await run2(h.deps);
  assert.equal(got,'prog.co.il');
  assert.ok(h.reads.some(x=>x.text.includes('מאתר פרוג')));
});
