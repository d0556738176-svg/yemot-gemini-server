import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {progressAnnouncement} from './youtube-playback-progress.js';
test('first and repeated hold responses use spoken text before ordered playback',async()=>{
 const source=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
 const start=source.indexOf('async function playSelected(');
 const fn=source.slice(start,source.indexOf('\n  try {\n    while(true)',start));
 let clock=0;const holds=[];const paths=['/2/youtubeaudio/abc/001'];
 const state={status:'running',progress:{stage:'provider'}};
 const ctx=vm.createContext({Date:{now:()=>1000*clock++},setTimeout:fn=>fn(),process:{env:{}},console:{info(){}},progressAnnouncement,sanitizeForYemot:x=>x,
  startYouTubePlaybackJob:()=>state,video:{videoId:'EZeWxl7N2DI',title:'test'},
  call:{read:async (messages,mode,options)=>{assert.equal(mode,'tap');assert.equal(options.allow_empty,true);assert.equal(options.empty_val,'None');assert.equal(options.min_digits,1);holds.push(messages);if(holds.length===2){state.status='ready';state.paths=paths;}},id_list_message:m=>m}});
 const playback=await vm.runInContext(fn+';playSelected(call,video)',ctx);
 assert.equal(holds.length,2);
 assert.ok(holds.every(m=>m.length===1&&m[0].type==='text'));
 assert.ok(holds[0][0].data.includes('מנוע ההורדה'));
 assert.ok(holds[1][0].data.includes('נא להמתין'));
 assert.equal(playback.length,2);
});
test('owner 235: hold loop speaks current download percentage even between throttled announcements',async()=>{
 const source=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
 const start=source.indexOf('async function playSelected(');
 const fn=source.slice(start,source.indexOf('\n  try {\n    while(true)',start));
 let clock=0;const holds=[];const paths=['/2/youtubeaudio/abc/001'];
 const state={status:'running',progress:{stage:'transferring',direct:true,bytes:20,totalBytes:100}};
 const ctx=vm.createContext({Date:{now:()=>1000*clock++},setTimeout:fn=>fn(),process:{env:{}},console:{info(){}},progressAnnouncement,sanitizeForYemot:x=>x,
  startYouTubePlaybackJob:()=>state,video:{videoId:'EZeWxl7N2DI',title:'test'},
  call:{read:async (messages)=>{holds.push(messages[0].data);if(holds.length===1)state.progress={stage:'transferring',direct:true,bytes:45,totalBytes:100};if(holds.length===2){state.status='ready';state.paths=paths;}},id_list_message:m=>m}});
 await vm.runInContext(fn+';playSelected(call,video)',ctx);
 assert.equal(holds.length,2);
 assert.ok(holds[0].includes('20 אחוז'),holds[0]);
 assert.ok(holds[1].includes('45 אחוז'),holds[1]);
});
