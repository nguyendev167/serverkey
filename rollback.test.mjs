import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,readdir,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const guide=await readFile(new URL('./PUSH-ROLLBACK.md',import.meta.url),'utf8');
const source=guide.match(/<<'NODE'\n([\s\S]*?)\nNODE/)[1];
function database(path,version,label) {
  const db=new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE records(value TEXT); PRAGMA user_version='+version);
  db.prepare('INSERT INTO records VALUES(?)').run(label);db.close();
}
function label(path) {
  const db=new DatabaseSync(path,{readOnly:true});
  const value={version:db.prepare('PRAGMA user_version').get().user_version,value:db.prepare('SELECT value FROM records').get().value};
  db.close();return value;
}
function restore(directory,name) {
  return spawnSync(process.execPath,['--input-type=module','-',name],{input:source,env:{...process.env,KEY_CENTER_DATA:directory},encoding:'utf8',windowsHide:true});
}

test('documented SQLite rollback saves the current database before restoring schema 5',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'keycenter-rollback-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const name='seller.before-key-details-fixture.sqlite';
  database(join(directory,'seller.sqlite'),6,'new-state');
  database(join(directory,name),5,'previous-state');
  const result=restore(directory,name);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(label(join(directory,'seller.sqlite')),{version:5,value:'previous-state'});
  const saved=(await readdir(directory)).filter(file=>file.startsWith('seller.before-manual-rollback-'));
  assert.equal(saved.length,1);
  assert.deepEqual(label(join(directory,saved[0])),{version:6,value:'new-state'});
  assert.equal((await readdir(directory)).some(file=>file.includes('.restore-')),false);
});

test('documented rollback refuses a wrong schema and paths outside the selected directory',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'keycenter-rollback-reject-'));
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const name='seller.before-key-details-wrong.sqlite';
  database(join(directory,'seller.sqlite'),6,'keep-current');
  database(join(directory,name),6,'wrong-snapshot');
  assert.notEqual(restore(directory,name).status,0);
  assert.notEqual(restore(directory,'../'+name).status,0);
  assert.deepEqual(label(join(directory,'seller.sqlite')),{version:6,value:'keep-current'});
  assert.equal((await readdir(directory)).filter(file=>file.startsWith('seller.before-manual-rollback-')).length,0);
});
