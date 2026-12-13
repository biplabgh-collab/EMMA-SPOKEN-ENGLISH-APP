/* Mic fallback for APK / Android WebView (no webkitSpeechRecognition there):
   records the voice, detects silence, sends a WAV to the student's own Gemini key for transcription. */
(function(){
  if(window.SpeechRecognition||window.webkitSpeechRecognition) return;
  if(!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia)) return;
  var VAD=window.EMMA_VAD||{silenceMs:1400,noSpeechMs:9000,maxMs:30000,threshold:0.02};
  function wav(chunks,sr){
    var n=0,o=0,i,j;chunks.forEach(function(c){n+=c.length});
    var all=new Float32Array(n);chunks.forEach(function(c){all.set(c,o);o+=c.length});
    var step=sr/16000,m=Math.floor(n/step),v=new DataView(new ArrayBuffer(44+m*2));
    function ws(p,s){for(var k=0;k<s.length;k++)v.setUint8(p+k,s.charCodeAt(k));}
    ws(0,"RIFF");v.setUint32(4,36+m*2,true);ws(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);ws(36,"data");v.setUint32(40,m*2,true);
    for(i=0;i<m;i++){var a=Math.floor(i*step),b=Math.min(n,Math.floor((i+1)*step)),s=0;for(j=a;j<b;j++)s+=all[j];s=s/Math.max(1,b-a);s=Math.max(-1,Math.min(1,s));v.setInt16(44+i*2,s<0?s*32768:s*32767,true);}
    return v.buffer;
  }
  function b64(buf){var u=new Uint8Array(buf),s="",k;for(k=0;k<u.length;k+=8192)s+=String.fromCharCode.apply(null,u.subarray(k,k+8192));return btoa(s);}
  function transcribe(data){
    var key=localStorage.getItem("emma_gemini_key")||"";
    if(!key||/^gsk_|^sk-or-/i.test(key)) return Promise.reject(new Error("nokey"));
    var models=window.GEMINI_MODELS||["gemini-2.5-flash","gemini-2.0-flash"],i=0;
    var body=JSON.stringify({contents:[{parts:[{text:"Transcribe this spoken English exactly as said, with simple punctuation. Output only the transcript. If there is no clear speech, output nothing."},{inline_data:{mime_type:"audio/wav",data:data}}]}]});
    function go(){
      if(i>=models.length) return Promise.reject(new Error("fail"));
      return fetch("https://generativelanguage.googleapis.com/v1beta/models/"+models[i++]+":generateContent",{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":key},body:body})
        .then(function(r){return r.json();})
        .then(function(d){var p=d&&d.candidates&&d.candidates[0]&&d.candidates[0].content&&d.candidates[0].content.parts;return (p&&p[0]&&p[0].text!=null)?String(p[0].text).trim():go();})
        .catch(go);
    }
    return go();
  }
  function SR(){this.lang="en-GB";this.continuous=false;this.interimResults=false;}
  SR.prototype.start=function(){
    var s=this;if(s._run)return;s._run=true;
    navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}}).then(function(stream){
      if(!s._run){stream.getTracks().forEach(function(t){t.stop();});return;}
      var AC=window.AudioContext||window.webkitAudioContext,ctx=new AC(),src=ctx.createMediaStreamSource(stream),pr=ctx.createScriptProcessor(4096,1,1);
      var chunks=[],talked=false,t0=Date.now(),last=t0,done=false;
      if(s.onstart)s.onstart();
      pr.onaudioprocess=function(e){
        if(done)return;
        var d=e.inputBuffer.getChannelData(0),c=new Float32Array(d),sum=0,k;
        for(k=0;k<c.length;k++)sum+=c[k]*c[k];
        var rms=Math.sqrt(sum/c.length),now=Date.now();chunks.push(c);
        if(rms>VAD.threshold){talked=true;last=now;}
        if((talked&&now-last>VAD.silenceMs)||(!talked&&now-t0>VAD.noSpeechMs)||now-t0>VAD.maxMs)s._stop();
      };
      src.connect(pr);pr.connect(ctx.destination);
      s._stop=function(){
        if(done)return;done=true;s._run=false;
        try{pr.disconnect();src.disconnect();}catch(x){}
        stream.getTracks().forEach(function(t){t.stop();});
        var sr=ctx.sampleRate;try{ctx.close();}catch(x){}
        if(!talked||s._abort){if(s.onend)s.onend();return;}
        transcribe(b64(wav(chunks,sr))).then(function(t){
          if(t){var r=[{transcript:t,confidence:0.9}];r.isFinal=true;if(s.onresult)s.onresult({resultIndex:0,results:[r]});}
        }).catch(function(){if(s.onerror)s.onerror({error:"network"});}).then(function(){if(s.onend)s.onend();});
      };
    }).catch(function(){s._run=false;if(s.onerror)s.onerror({error:"not-allowed"});if(s.onend)s.onend();});
  };
  SR.prototype.stop=function(){if(this._stop)this._stop();else this._run=false;};
  SR.prototype.abort=function(){this._abort=true;this.stop();};
  window.SpeechRecognition=SR;window.webkitSpeechRecognition=SR;
})();
