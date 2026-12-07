import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import ffmpegPath from 'ffmpeg-static';
import {downloadAuthorizedAudioToYemot} from '../youtube-authorized-playback.js';
const receipts=new Map(); // cache receipts the code writes and reads back during a test

test('branch 2 uses vision audio and sends WAV to simulated Yemot', {skip:!ffmpegPath||!existsSync(ffmpegPath)}, async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'stage-vision-')); const saved=globalThis.fetch;const env={...process.env};let count=0,uploaded=false;
 try {
  let name=path.join(dir,'tone.m4a');execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','sine=frequency=500:duration=2','-c:a','aac','-y',name]);
  let audio=await readFile(name);process.env.YEMOT_API_KEY='fake-key';delete process.env.YOUTUBE_VISIONOS_EXPERIMENT;
  globalThis.fetch=async(input,options={})=>{
   const url=new URL(input);
   if(url.hostname==='www.youtube.com') return Response.json({playabilityStatus:{status:'OK'},streamingData:{adaptiveFormats:[{mimeType:'audio/mp4',url:'https://mock.googlevideo.com/a',contentLength:String(audio.length),bitrate:128000}]}});
   if(url.hostname==='mock.googlevideo.com')return new Response(audio);
   if(url.pathname.endsWith('/GetFile')&&receipts.has(url.searchParams.get('what')))return Response.json({responseStatus:'OK',file:{exists:true,size:receipts.get(url.searchParams.get('what')).length}});
   if(url.hostname==='www.call2all.co.il'&&url.pathname.endsWith('/GetFile'))return Response.json(uploaded?{responseStatus:'OK',file:{exists:true,size:64000}}:{responseStatus:'ERROR',message:'file not found'});
   if(url.pathname.endsWith('/DownloadFile'))return receipts.has(url.searchParams.get('path'))?new Response(receipts.get(url.searchParams.get('path'))):new Response('',{status:404});
   if(url.pathname.endsWith('/UploadFile')&&!/\.wav$/i.test(url.searchParams.get('path')||'')){receipts.set(url.searchParams.get('path'),Buffer.from(await options.body.get('file').arrayBuffer()).toString());return Response.json({responseStatus:'OK'});} // cache receipts (JSON)
   if(url.hostname==='www.call2all.co.il'&&url.pathname.endsWith('/UploadFile')){
    let wav=Buffer.from(await options.body.get('file').arrayBuffer());assert.equal(wav.subarray(0,4).toString(),'RIFF');assert.equal(wav.readUInt32LE(24),16000);count++;uploaded=true;return Response.json({responseStatus:'OK'});
   }
   throw new Error('Unexpected request');
  };
  let result=await downloadAuthorizedAudioToYemot('testvideo01');
  assert.equal(result.chunkCount,1);assert.equal(count,1);
 } finally {globalThis.fetch=saved;process.env=env;await rm(dir,{recursive:true,force:true});}
});

test('vision failure reaches existing fallback without uploading',async()=>{
 const saved=globalThis.fetch;const env={...process.env};let uploads=0;
 try {
  delete process.env.YOUTUBE_VISIONOS_EXPERIMENT;delete process.env.SUPABASE_URL;delete process.env.SUPABASE_KEY;delete process.env.AUTHORIZED_AUDIO_SOURCES_JSON;
  globalThis.fetch=async input=>{let u=new URL(input);if(u.hostname==='www.youtube.com')return Response.json({playabilityStatus:{status:'LOGIN_REQUIRED'}});if(u.hostname==='www.call2all.co.il')uploads++;throw new Error('unexpected request');};
  await assert.rejects(downloadAuthorizedAudioToYemot('testvideo02'),e=>e.code==='youtube_login_required'&&/LOGIN_REQUIRED/.test(e.cause?.message||''));assert.equal(uploads,0);
 } finally {globalThis.fetch=saved;process.env=env;}
});

test('multi-chunk audio uploads every chunk in order and verifies each', {skip:!ffmpegPath||!existsSync(ffmpegPath)}, async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'stage-long-'));const saved=globalThis.fetch;const env={...process.env};const uploaded=new Map();
 try {
  const name=path.join(dir,'long.m4a');execFileSync(ffmpegPath,['-v','error','-f','lavfi','-i','sine=frequency=440:duration=250','-c:a','aac','-y',name]);
  const audio=await readFile(name);process.env.YEMOT_API_KEY='fake-key';delete process.env.YOUTUBE_VISIONOS_EXPERIMENT;
  globalThis.fetch=async(input,options={})=>{
   const url=new URL(input);
   if(url.hostname==='www.youtube.com') return Response.json({playabilityStatus:{status:'OK'},streamingData:{adaptiveFormats:[{mimeType:'audio/mp4',url:'https://mock.googlevideo.com/a',contentLength:String(audio.length),bitrate:128000}]}});
   if(url.hostname==='mock.googlevideo.com')return new Response(audio);
   if(url.pathname.endsWith('/GetFile')&&receipts.has(url.searchParams.get('what')))return Response.json({responseStatus:'OK',file:{exists:true,size:receipts.get(url.searchParams.get('what')).length}});
   if(url.pathname.endsWith('/GetFile'))return Response.json(uploaded.has(url.searchParams.get('what'))?{responseStatus:'OK',file:{exists:true,size:64000,duration:uploaded.get(url.searchParams.get('what'))}}:{responseStatus:'ERROR',message:'file not found'});
   if(url.pathname.endsWith('/DownloadFile'))return receipts.has(url.searchParams.get('path'))?new Response(receipts.get(url.searchParams.get('path'))):new Response('',{status:404});
   if(url.pathname.endsWith('/UploadFile')&&!/\.wav$/i.test(url.searchParams.get('path')||'')){receipts.set(url.searchParams.get('path'),Buffer.from(await options.body.get('file').arrayBuffer()).toString());return Response.json({responseStatus:'OK'});} // cache receipts (JSON)
   if(url.pathname.endsWith('/UploadFile')){const wav=Buffer.from(await options.body.get('file').arrayBuffer());uploaded.set(url.searchParams.get('path'),(wav.length-44)/16000);return Response.json({responseStatus:'OK'});}
   throw new Error('Unexpected request');
  };
  // A file over the single-file limit is uploaded in parts (1 GB live; 1 MB here).
  process.env.BRANCH2_SINGLE_FILE_MAX_MB='1';
  const result=await downloadAuthorizedAudioToYemot('testvideo03');
  // Parts live in the video's own folder (hex of its id), numbered in order.
  const hex=Buffer.from('testvideo03').toString('hex');
  assert.deepEqual(result.playbackPaths.map(x=>x.replace(/q\d+_/,'q_')),['/2/youtubeaudio/'+hex+'/q_001','/2/youtubeaudio/'+hex+'/q_002','/2/youtubeaudio/'+hex+'/q_003']);
  const secs=[...uploaded.values()];const total=secs.reduce((a,b)=>a+b,0);
  assert.ok(Math.abs(total-250)<1.5,'total duration preserved: '+total);
  assert.ok(Math.abs(secs[0]-120)<1 && Math.abs(secs[1]-120)<1,'first chunks are 120s');
 } finally {globalThis.fetch=saved;process.env=env;await rm(dir,{recursive:true,force:true});}
});

test('HTML returned instead of audio is rejected before any upload', {skip:!ffmpegPath||!existsSync(ffmpegPath)}, async()=>{
 const saved=globalThis.fetch;const env={...process.env};let uploads=0;const html=Buffer.from('<html>blocked</html>');
 try {
  process.env.YEMOT_API_KEY='fake-key';delete process.env.YOUTUBE_VISIONOS_EXPERIMENT;
  globalThis.fetch=async input=>{const u=new URL(input);
   if(u.hostname==='www.youtube.com')return Response.json({playabilityStatus:{status:'OK'},streamingData:{adaptiveFormats:[{mimeType:'audio/mp4',url:'https://mock.googlevideo.com/h',contentLength:String(html.length),bitrate:1}]}});
   if(u.hostname==='mock.googlevideo.com')return new Response(html);
   if(u.pathname.endsWith('/UploadFile'))uploads++;return Response.json({responseStatus:'OK'});};
  await assert.rejects(downloadAuthorizedAudioToYemot('testvideo04'),/ffmpeg failed/);assert.equal(uploads,0);
 } finally {globalThis.fetch=saved;process.env=env;}
});
