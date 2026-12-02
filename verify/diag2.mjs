import { execSync, spawn } from 'node:child_process';
const sh=(c,t=600000)=>{ try { return execSync(c,{timeout:t,stdio:['ignore','pipe','pipe'],shell:'/bin/bash'}).toString(); } catch(e){ return 'ERR '+(e.stdout||'')+(e.stderr||'').toString().slice(-1500); } };
console.log(sh('node --version; cd /tmp && curl -fsSL -o yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux && chmod +x yt-dlp && ./yt-dlp --version'));
console.log(sh('curl -fsSL https://deno.land/install.sh | sh -s -- -y >/dev/null 2>&1; ls ~/.deno/bin'));
console.log(sh('cd /tmp && git clone -q --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git bg && cd bg/server && npm ci --no-audit --no-fund 2>&1 | tail -2 && npx tsc && ls build | head'));
console.log(sh('curl -sI https://github.com/Brainicism/bgutil-ytdlp-pot-provider/releases/download/2.0.2/bgutil-ytdlp-pot-provider.zip | head -1; mkdir -p /tmp/plug && curl -fsSL -o /tmp/plug/bgutil-ytdlp-pot-provider.zip https://github.com/Brainicism/bgutil-ytdlp-pot-provider/releases/download/2.0.2/bgutil-ytdlp-pot-provider.zip && unzip -l /tmp/plug/bgutil-ytdlp-pot-provider.zip | head'));
const srv=spawn('node',['build/main.js'],{cwd:'/tmp/bg/server',stdio:['ignore','pipe','pipe']}); let out=''; srv.stdout.on('data',d=>out+=d); srv.stderr.on('data',d=>out+=d);
await new Promise(r=>setTimeout(r,8000)); console.log('server log:',out.slice(0,400));
console.log(sh('curl -s -X POST http://127.0.0.1:4416/get_pot -H "content-type: application/json" -d "{}" | head -c 200'));
console.log(sh(`curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg | sudo gpg --yes --dearmor -o /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg && echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/cloudflare-client.list >/dev/null && sudo apt-get -qq update >/dev/null && sudo apt-get -qq install -y cloudflare-warp >/dev/null 2>&1; sleep 3; warp-cli --accept-tos registration new; warp-cli --accept-tos mode proxy; warp-cli --accept-tos connect; sleep 8; warp-cli --accept-tos status; curl -s --socks5-hostname 127.0.0.1:40000 https://www.cloudflare.com/cdn-cgi/trace | grep -E "warp|ip="`,600000));
const P='export PATH=$HOME/.deno/bin:$PATH; cd /tmp && ';
for(const [id,client,plug] of [['skNEd04m2mE','mweb',1],['wCKMxWznehQ','mweb',1],['GcDg68KCrrQ','mweb',1],['FVq189tvmsw','mweb',1],['skNEd04m2mE','default',0],['wCKMxWznehQ','web_safari',0],['GcDg68KCrrQ','mweb',0]]){
  const t0=Date.now();
  const r=sh(P+`timeout 240 ./yt-dlp -v --proxy socks5://127.0.0.1:40000 ${plug?'--plugin-dirs /tmp/plug':'--no-plugin-dirs'} --extractor-args "youtube:player_client=${client}" -f bestaudio -o '/tmp/o_${id}_${client}.%(ext)s' --no-part --socket-timeout 30 -- ${id} 2>&1 | grep -E "ETA|Generating|Retrieved a gvs|ERROR|Sign in|100%|Destination|SABR|403" | tail -6`,300000);
  console.log(`== ${id} ${client} plugin=${plug} ${Math.round((Date.now()-t0)/1000)}s\n${r}`);
}
console.log(sh('ls -la /tmp/o_* 2>/dev/null'));
srv.kill();
