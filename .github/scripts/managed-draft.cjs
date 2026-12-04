const {execFileSync}=require('node:child_process');
const {readFileSync,existsSync,appendFileSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');

// 草稿以实际发布提交为目标。标签发布后先核对冻结日志，避免创建第二份 changelog。
function checkNotes(version,read) {
  const marker=JSON.parse(read('.github/managed-releases/'+version+'.json'));
  if (marker.version!==version) throw new Error('受管日志版本不符');
  for (const lang of ['en','zh']) {
    const markdown=read('docs/assets/changelog/'+lang+'/changelog.md').replaceAll('\r\n','\n').trimStart();
    const end=markdown.slice(1).search(/^# v\d+\.\d+\.\d+/m);
    const section=(end<0?markdown:markdown.slice(0,end+1)).trimEnd();
    if (!section.startsWith('# v'+version+'\n')||createHash('sha256').update(section).digest('hex')!==marker.sha256[lang])
      throw new Error('受管日志摘要冲突 '+lang);
  }
}
const phase=process.argv[2];
if (phase==='check') {
  const version=/^v(\d+\.\d+\.\d+)$/.exec(process.env.TAG)?.[1];
  if(version && existsSync('.github/managed-releases/'+version+'.json')) {
    checkNotes(version,path=>readFileSync(path,'utf8'));
    appendFileSync(process.env.GITHUB_OUTPUT,'verified=true\n');
  }
} else if (phase==='draft') {
  const {repository,version,releaseSha}=JSON.parse(readFileSync(join(process.env.RELEASE_ARTIFACT_DIR,'manifest.json'),'utf8'));
  if(repository!=='VisActor/VRender'||!/^\d+\.\d+\.\d+$/.test(version)||!/^[0-9a-f]{40}$/.test(releaseSha))throw new Error('发布清单无效');
  const tag='v'+version;
  const run=(bin,args)=>execFileSync(bin,args,{encoding:'utf8'});
  checkNotes(version,path=>run('git',['show',releaseSha+':'+path]));
  // gh 对已存在的 tag 忽略 --target；轻量或附注标签都必须解到本次发布提交。
  const ref='refs/tags/'+tag;
  const remote=run('git',['ls-remote','--tags','origin',ref,ref+'^{}']).trim();
  if(remote){
    const refs=new Map(remote.split('\n').map(line=>{
      const [oid,name]=line.split('\t');
      if(!/^[0-9a-f]{40}$/.test(oid) || ![ref,ref+'^{}'].includes(name)) throw new Error('tag 回读不符');
      return [name,oid];
    }));
    if(!refs.has(ref) || (refs.get(ref+'^{}') ?? refs.get(ref))!==releaseSha) throw new Error('已有 tag 目标冲突');
  }
  // 仅已确认不存在时创建；API 故障时保留原任务下次回读。
  const rows=JSON.parse(run('gh',['api','--paginate','--slurp','repos/'+repository+'/releases?per_page=100'])).flat().filter(row=>row.tag_name===tag);
  if(rows.length){
    if(rows.length!==1||rows[0].target_commitish!==releaseSha)throw new Error('已有 Release 目标冲突');
  } else run('gh',['release','create',tag,'--repo',repository,'--target',releaseSha,'--draft','--title',tag,'--notes','Managed release '+tag]);
} else throw new Error('未知受管 Release 操作');
