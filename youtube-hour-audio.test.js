import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { existsSync } from 'node:fs';
// The server's own ffmpeg where there is one (as tv-fill.test.js does);
// ffmpeg-static where there is none. The package binary may be absent
// when installs run with --ignore-scripts (the pre-push check does).
const ffmpegBin = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(b => existsSync(b)) || ffmpegPath;
// No ffmpeg anywhere (the pre-push check installs with --ignore-scripts, so
// the ffmpeg-static binary is absent there): skip instead of failing on spawn.
const HAS_FFMPEG = existsSync(ffmpegBin);
const exec=promisify(execFile);
async function productionChunker(){
  const source=await fs.readFile(new URL('./youtube-authorized-playback.js',import.meta.url),'utf8');
  // 7.12: runFfmpeg became async - the slice takes its 'async' too.
  const at=source.indexOf('async function runFfmpeg(');
  const run=source.slice(at>=0?at:source.indexOf('function runFfmpeg('),source.indexOf('async function makeChunks('));
  const chunks=source.slice(source.indexOf('async function makeChunks('),source.indexOf('async function uploadToYemot('));
  const context=vm.createContext({fs,path,spawn,ffmpegPath:ffmpegBin,FFMPEG_TIMEOUT_MS:900000,AbortController,AbortSignal,setTimeout,clearTimeout,console:{info(){}}});
  return vm.runInContext(run+chunks+';makeChunks',context);
}
function pcmDuration(b){
  assert.equal(b.subarray(0,4).toString(),'RIFF');
  assert.equal(b.readUInt32LE(4)+8,b.length,'WAV must be closed before upload');
  for(let i=12;i+8<=b.length;){
    const size=b.readUInt32LE(i+4);
    if(b.subarray(i,i+4).toString()==='data')return size/16000;
    i+=8+size+(size%2);
  }
  assert.fail('missing PCM data');
}
test('65 minutes converts to complete ordered finalized WAVs and uploads before conversion ends',{timeout:180000,skip:!HAS_FFMPEG&&'ffmpeg binary not installed'},async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hour-audio-test-'));
  try {
    const source=path.join(temp,'long.mp3');
    await exec(ffmpegBin,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','sine=frequency=440:sample_rate=22050','-t','3905','-c:a','libmp3lame','-b:a','96k',source],{timeout:120000});
    const makeChunks=await productionChunker();
    let seconds=0,overlap=false;const indices=[];
    const files=await makeChunks(source,path.join(temp,'chunks'),undefined,async(file,index,info)=>{
      indices.push(index);seconds+=pcmDuration(await fs.readFile(file));overlap ||= info.converting;
    });
    assert.equal(files.length,33);assert.equal(indices.join(','),Array.from({length:33},(_,i)=>i).join(','));
    assert.ok(Math.abs(seconds-3905)<1,'complete duration preserved');
    assert.ok(overlap,'closed chunks must become available before the whole conversion ends');
  } finally {await fs.rm(temp,{recursive:true,force:true});}
});
test('upload failure aborts conversion and never returns a partial ready list',{timeout:30000,skip:!HAS_FFMPEG&&'ffmpeg binary not installed'},async()=>{
 const makeChunks=await productionChunker(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'chunk-failure-'));
 try{
  const source=path.join(temp,'source.wav');
  await exec(ffmpegBin,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','anullsrc=r=8000:cl=mono','-t','245',source]);
  await assert.rejects(makeChunks(source,path.join(temp,'chunks'),undefined,async()=>{throw Error('upload failed');}),/upload failed/);
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('already aborted conversion cannot return ready chunks',{skip:!HAS_FFMPEG&&'ffmpeg binary not installed'},async()=>{
 const makeChunks=await productionChunker(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'chunk-abort-'));
 try{const controller=new AbortController();controller.abort();await assert.rejects(makeChunks('/missing',temp,controller.signal),e=>e.name==='AbortError');}
 finally{await fs.rm(temp,{recursive:true,force:true});}
});
