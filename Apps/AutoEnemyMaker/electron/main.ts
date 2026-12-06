import {app} from 'electron';
import {createEnemyWindowService} from './window-service';
let service:ReturnType<typeof createEnemyWindowService>|undefined;
const ownsInstance=app.requestSingleInstanceLock();if(!ownsInstance)app.quit();
app.on('second-instance',()=>service?.focus());
if(ownsInstance)void app.whenReady().then(()=>{
  service=createEnemyWindowService({dataRoot:app.getPath('userData'),resourceRoot:app.isPackaged?process.resourcesPath:app.getAppPath()});
  service.open();
});
app.on('window-all-closed',()=>{void service?.shutdown();app.quit();});
