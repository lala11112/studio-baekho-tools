import {app,BrowserWindow,ipcMain,dialog,shell,WebContentsView,type Rectangle,type WebContents,type IpcMainInvokeEvent} from 'electron';
import path from 'node:path';
import {readFile,stat} from 'node:fs/promises';
import {UnityService} from './services/unity';
import {atomicWrite,installIntegration,projectFile,optionalRead,verifyProject} from './services/files';
import {normalizeBlueprint} from '../src/shared/blueprint';
import {AiService} from './services/ai';
import type {AssetRef,EnemyBlueprint,PreviewFrameRequest,AiAttackRequest,AiConceptRequest} from '../src/shared/types';

// The standalone app and the Baekho Tools embedded view share the same handlers.
/** Persistent on purpose: the light/dark theme choice lives in this page's localStorage. */
const FORGE_PARTITION='persist:enemy-forge';

export function createEnemyWindowService(options:{
  dataRoot:string;
  resourceRoot:string;
  integrated?:boolean;
  /** When set, the forge renders inside this window instead of its own window. */
  host?:()=>BrowserWindow;
}){
  const prefix=options.integrated?'enemy-forge:':'forge:';
  const productionPage=path.join(__dirname,'../dist/index.html');
  const devUrl=!options.integrated&&!app.isPackaged&&process.env.FORGE_DEV_URL?process.env.FORGE_DEV_URL:'';
  const channels:string[]=[];
  let window:BrowserWindow|null=null;
  let view:WebContentsView|null=null;
  let unity:UnityService|null=null;
  let ai:AiService|null=null;
  let ready:Promise<void>=Promise.resolve();
  let writing=false;
  const contents=():WebContents|undefined=>window&&!window.isDestroyed()?window.webContents:view&&!view.webContents.isDestroyed()?view.webContents:undefined;
  const dialogParent=():BrowserWindow=>window&&!window.isDestroyed()?window:options.host!();
  const progress=(payload:unknown)=>{const target=contents();if(target)target.send(prefix+'progress',payload);};

  async function exclusive<T>(fn:()=>Promise<T>):Promise<T>{if(writing)throw new Error('다른 생성 작업이 진행 중입니다.');writing=true;try{return await fn();}finally{writing=false;}}
  function assertSender(event:IpcMainInvokeEvent){
    const target=contents();
    if(!target||event.sender!==target||event.senderFrame!==target.mainFrame)throw new Error('허용되지 않는 요청입니다.');
  }
  function handle(name:string,fn:(...args:any[])=>unknown){
    const channel=prefix+name;channels.push(channel);
    ipcMain.handle(channel,async(event,...args)=>{assertSender(event);await ready;return fn(...args);});
  }

  function registerHandlers(){
    const u=()=>unity!,a=()=>ai!;
    handle('connect',()=>exclusive(async()=>{const c=await u().connect();await a().recoverPending();await atomicWrite(path.join(options.dataRoot,'project.json'),JSON.stringify(c));return c;}));
    handle('choose-project',async()=>{const result=await dialog.showOpenDialog(dialogParent(),{title:'Unity 프로젝트 폴더',properties:['openDirectory']});if(result.canceled)return null;const root=result.filePaths[0];await verifyProject(root);u().selectedRoot=root;return root;});
    handle('install',(root:string)=>exclusive(async()=>{
      if(typeof root!=='string')throw new Error('프로젝트 경로가 필요합니다.');u().selectedRoot=root;await u().connect();
      progress({stage:'연동 설치',message:'Unity 연동 스크립트를 설치하고 있습니다.'});
      await installIntegration(root,path.join(options.resourceRoot,'unity-integration'));
      await u().call('refresh');
      for(let n=0;n<90;n++){await new Promise(r=>setTimeout(r,1000));let s;try{s=await u().call('ready');}catch(e){if(n===89)throw e;continue;}if(s.hasErrors)throw new Error('Unity 컴파일 오류가 있습니다. 콘솔을 확인하세요.');if(s.ready){progress({stage:'완료',message:'Unity 연동이 준비되었습니다.'});return;}}
      throw new Error('Unity 컴파일이 완료되지 않았습니다. 잠시 후 연결을 다시 시도하세요.');
    }));
    handle('catalog',(kind='normal')=>{if(!['normal','boss'].includes(kind))throw new Error('설계 종류가 올바르지 않습니다.');return u().call('catalog',{kind});});
    handle('animation-info',(controller:AssetRef|null)=>{if(controller!==null&&(!controller||typeof controller.guid!=='string'||typeof controller.localId!=='string'))throw new Error('컨트롤러 참조가 올바르지 않습니다.');return u().call('animation_info',{controller});});
    handle('analyze-model',(blueprint:EnemyBlueprint)=>{blueprint=normalizeBlueprint(blueprint);return u().call('analyze_model',{blueprint});});
    handle('assets-search',(query:string,kinds:string[])=>{if(typeof query!=='string'||query.length>200||!Array.isArray(kinds)||kinds.some(k=>!['Model','GameObject','AnimationClip','AnimatorController','Material','AudioClip'].includes(k)))throw new Error('에셋 검색 조건이 올바르지 않습니다.');return u().call('assets_search',{query,kinds,limit:150});});
    handle('validate',(blueprint:EnemyBlueprint)=>{blueprint=normalizeBlueprint(blueprint);return u().call('validate',{blueprint});});
    handle('build',(blueprint:EnemyBlueprint)=>exclusive(()=>u().build(blueprint,()=>progress({stage:'Unity 준비 대기',message:'Play Mode 종료와 컴파일·에셋 갱신 완료를 기다립니다.'}))));
    handle('save',async(b:EnemyBlueprint)=>{b=normalizeBlueprint(b);const r=await dialog.showSaveDialog(dialogParent(),{title:'적 설계 저장',defaultPath:`${b.name}.enemyforge.json`,filters:[{name:'Enemy Forge 설계',extensions:['json']}]});if(r.canceled||!r.filePath)return null;await atomicWrite(r.filePath,JSON.stringify(b,null,2));return r.filePath;});
    handle('open',async()=>{const r=await dialog.showOpenDialog(dialogParent(),{title:'적 설계 열기',filters:[{name:'Enemy Forge 설계',extensions:['json']}],properties:['openFile']});if(r.canceled)return null;const file=r.filePaths[0];if((await stat(file)).size>5*1024*1024)throw new Error('설계 파일이 너무 큽니다.');return normalizeBlueprint(JSON.parse(await readFile(file,'utf8')));});
    handle('preview-open',(blueprint:EnemyBlueprint)=>{blueprint=normalizeBlueprint(blueprint);return u().call('preview_open',{blueprint});});
    handle('preview-frame',async(r:PreviewFrameRequest)=>{if(!Number.isFinite(r.time)||r.time<0||![r.yaw,r.pitch,r.zoom].every(Number.isFinite)||r.moveParameters!==undefined&&(!Array.isArray(r.moveParameters)||r.moveParameters.length!==2||!r.moveParameters.every(Number.isFinite)))throw new Error('잘못된 미리보기 요청입니다.');r={...r,blueprint:normalizeBlueprint(r.blueprint)};const result=await u().call('preview_frame',r as any);return {...result,dataUrl:await u().previewImage(result.imagePath,r.sessionId)};});
    handle('preview-close',(sessionId:string)=>u().call('preview_close',{sessionId}));
    handle('ai-status',()=>a().status());
    handle('ai-login',async()=>{const url=await a().login();if(url===null)return;const parsed=new URL(url);if(parsed.protocol!=='https:'||!['auth.openai.com','auth.chatgpt.com','chatgpt.com'].includes(parsed.hostname))throw new Error('로그인 URL을 확인할 수 없습니다.');await shell.openExternal(url);});
    handle('ai-select',async()=>{const name=await a().currentProvider()==='claude'?'Claude Code':'Codex';const r=await dialog.showOpenDialog(dialogParent(),{title:`${name} 실행 파일`,filters:process.platform==='win32'?[{name,extensions:['exe']}]:[],properties:['openFile']});return r.canceled?a().status():a().selectExecutable(r.filePaths[0]);});
    handle('ai-provider',(provider:unknown)=>{if(provider!=='codex'&&provider!=='claude')throw new Error('지원하지 않는 AI 엔진입니다.');return a().setProvider(provider);});
    handle('ai-generate',(request:AiAttackRequest)=>exclusive(()=>{request={...request,blueprint:normalizeBlueprint(request.blueprint)};return a().generate(request);}));
    handle('ai-concept',(request:AiConceptRequest)=>exclusive(()=>{request={...request,blueprint:normalizeBlueprint(request.blueprint)};return a().generateConcept(request);}));
    handle('ai-cancel',()=>a().cancel());
    handle('reveal',async(relative:string)=>{if(typeof relative!=='string'||!relative.startsWith('Assets/'))throw new Error('출력 경로를 확인하세요.');shell.showItemInFolder(await projectFile(u().root,relative));});
  }

  function startServices(){
    if(unity)return;
    unity=new UnityService();
    ai=new AiService({dataDirectory:path.join(options.dataRoot,'ai'),getProjectRoot:()=>unity!.root,unity:(action,payload)=>unity!.call(action,payload),onProgress:progress});
    ready=(async()=>{
      let saved:any=null;try{saved=JSON.parse(await optionalRead(path.join(options.dataRoot,'project.json'))??'null');}catch{/* A damaged preference must not prevent launching the app. */}
      unity!.selectedRoot=typeof saved?.projectRoot==='string'?saved.projectRoot:'';
    })();
    registerHandlers();
  }
  async function stopServices(){
    ai?.dispose();ai=null;
    const closing=unity?.dispose();unity=null;
    for(const channel of channels.splice(0))ipcMain.removeHandler(channel);
    await closing;
  }
  function harden(web:WebContents){
    web.session.setPermissionRequestHandler((_c,_p,callback)=>callback(false));
    web.session.setPermissionCheckHandler(()=>false);
    web.setWindowOpenHandler(()=>({action:'deny'}));
    web.on('will-navigate',(event,url)=>{if(!devUrl||!url.startsWith(devUrl+'/'))event.preventDefault();});
    web.on('will-attach-webview',event=>event.preventDefault());
  }

  function createWindow(){
    window=new BrowserWindow({width:1540,height:980,minWidth:1100,minHeight:740,title:'Baekho Enemy Forge',backgroundColor:'#f7f8f4',show:false,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    harden(window.webContents);
    window.once('ready-to-show',()=>window?.show());
    window.on('closed',()=>{window=null;});
    if(devUrl)void window.loadURL(devUrl);else void window.loadFile(productionPage);
  }

  // Embedded mode: the same page and handlers, rendered as a view in the host window.
  function createView():WebContentsView{
    const parent=options.host!();
    const created=new WebContentsView({webPreferences:{preload:path.join(__dirname,'integrated-preload.cjs'),contextIsolation:true,nodeIntegration:false,partition:FORGE_PARTITION,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,backgroundThrottling:false}});
    const web=created.webContents;
    harden(web);
    const storage=web.session;
    web.on('render-process-gone',()=>{if(!web.isDestroyed())web.close();});
    web.once('destroyed',()=>{
      storage.flushStorageData();
      ai?.cancel();
      if(view===created)view=null;
      if(!parent.isDestroyed())parent.contentView.removeChildView(created);
    });
    parent.contentView.addChildView(created);
    created.setVisible(false);
    void web.loadFile(productionPage);
    return created;
  }

  return {
    /** Embedded mode: shows the forge inside the host window at the given rectangle. */
    show(bounds:Rectangle){
      startServices();
      if(!view)view=createView();
      view.setBounds(bounds);view.setVisible(true);view.webContents.focus();
    },
    resize(bounds:Rectangle){view?.setBounds(bounds);},
    hide(){view?.setVisible(false);},
    /** Embedded mode: runs a host-owned script in the forge page (e.g. return to the first screen). */
    runInView(script:string):Promise<unknown>{
      if(!view||view.webContents.isDestroyed())return Promise.resolve(undefined);
      return view.webContents.executeJavaScript(script,true);
    },
    open(){
      if(window&&!window.isDestroyed()){window.restore();window.show();window.focus();return;}
      startServices();createWindow();
    },
    focus(){if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}},
    hasActiveWork:()=>writing,
    isOpen:()=>Boolean((window&&!window.isDestroyed())||(view&&!view.webContents.isDestroyed())),
    async shutdown(){
      if(view&&!view.webContents.isDestroyed())view.webContents.close();
      await stopServices();
    },
  };
}
