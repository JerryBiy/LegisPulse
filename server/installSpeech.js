import {spawnSync} from 'node:child_process'

// Keep local UI builds light. Render builds verify actual CPU inference before rollout.
if(process.env.RENDER==='true'&&process.env.PULSE_OFFLINE!=='true'){
  for(const args of [['worker/local-speech/install_cloud.py'],['-B','-S','worker/local-speech/cloud.py','--check']]){
    const run=spawnSync('python3',args,{stdio:'inherit',timeout:300000,
      env:{PATH:process.env.PATH,LANG:'C.UTF-8',PYTHONUTF8:'1'}})
    if(run.status!==0)throw Error('Public speech installation or inference failed')
  }
}
