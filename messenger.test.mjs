import test from 'node:test';
import assert from 'node:assert/strict';
import {createMessenger} from './messenger-server.mjs';
test('registration, private/group chat, access control and attachments',async t=>{
 const {server,db}=createMessenger();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.close();db.close()});
 const base='http://127.0.0.1:'+server.address().port+'/api/messenger';
 async function req(path,body,cookie){const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json','X-Gani-Request':'1'})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]}}
 const a=await req('/register',{name:'testerA',password:'test-password-a'}),b=await req('/register',{name:'testerB',password:'test-password-b'}),c=await req('/register',{name:'testerC',password:'test-password-c'});
 assert.equal(a.status,201);assert.equal(b.status,201);
 const room=await req('/rooms',{kind:'private',users:[b.data.id]},a.cookie);assert.equal(room.status,201);
 assert.equal((await req('/messages',{room:room.data.id,body:'Salaan'},a.cookie)).status,201);
 assert.equal((await req('/messages?room='+room.data.id,undefined,b.cookie)).data[0].body,'Salaan');
 assert.equal((await req('/messages?room='+room.data.id,undefined,c.cookie)).status,403);
 const group=await req('/rooms',{kind:'group',title:'Koox',users:[b.data.id,c.data.id]},a.cookie);assert.equal(group.status,201);
 assert.equal((await req('/messages',{room:group.data.id,body:'Kooxda'},b.cookie)).status,201);
 assert.equal((await req('/messages?room='+group.data.id,undefined,c.cookie)).data[0].body,'Kooxda');
 const f=await req('/files',{room:room.data.id,name:'note.txt',mime:'text/plain',data:Buffer.from('hello').toString('base64')},a.cookie);assert.equal(f.status,201);
 const denied=await fetch(base+'/files/'+f.data.id,{headers:{Cookie:c.cookie}});assert.equal(denied.status,404);
 const file=await fetch(base+'/files/'+f.data.id,{headers:{Cookie:b.cookie}});assert.equal(await file.text(),'hello');
 assert.equal((await req('/logout',{},a.cookie)).status,200);assert.equal((await req('/me',undefined,a.cookie)).status,401);
});
