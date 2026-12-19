import { readFileSync } from 'fs';
import { join } from 'path';
const read=(p:string)=>readFileSync(join(__dirname,p),'utf8');
describe('backup is non-blocking',()=>{
 it('full backup never enters maintenance or pauses queues',()=>{
  const s=read('backup.service.ts');
  expect(s).not.toContain("enterMaintenance('full_backup')");
  expect(s).toContain("enterMaintenance('restore')");
 });
 it('request gate blocks only restore, never backup writes/login',()=>{
  const s=read('../main.ts');
  expect(s).not.toContain('writes are temporarily paused');
  expect(s).not.toContain("{ status: 'running', scope: 'db_files' }");
  expect(s).toContain("maintenance.mode === 'restore';");
 });
 it('media queue pauses only for restore',()=>{
  const s=read('../media/media-queue/media-queue.service.ts');
  expect(s).not.toContain("{ status: 'running', scope: 'db_files' }");
 });
});
