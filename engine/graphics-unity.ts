import { isGraphicsProductionFile } from '../shared/graphics';
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { runProcess } from "./local";
import { isGraphicsClipName, type AssetVersion, type GraphicsFile, type GraphicsObject, type UnityClipSettings, type UnityDelivery, type UnityTargetProfile } from "../shared/graphics";
import { normalizePhysicalSize, type PhysicalSize, type SizeVector } from "../shared/graphics-size";
import { validateUnityRigContract, type UnityRigContract } from "../shared/graphics-rig";
import {normalizeUnityLinearIntensity,serializedUnityColorSpace,validUnityTargetProfilePolicy,unityTargetProfileMatches,parseUnityProfileRequest,type UnityTargetProfilePolicy} from '../shared/graphics-unity-profile';

export const GRAPHICS_UNITY_CONVERTER = "graphics-unity-1";
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const sha = (file: string) => digest(fs.readFileSync(file));
const json = (file: string) => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const slash = (p: string) => p.replaceAll("\\", "/");
const read = (file: string) => fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
const profileRequest=(file:string)=>parseUnityProfileRequest(read(file)) as QueueRequest;
const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2));
  fs.renameSync(file + ".tmp", file);
};
function contained(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative !== "" && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative);
}
/** Reject junctions/symlinks in existing ancestors, including destinations not created yet. */
function safePath(root: string, relative: string) {
  if (path.isAbsolute(relative) || relative.includes("\0")) throw Error("외부 경로는 Unity 관리 파일로 사용할 수 없습니다.");
  const file = path.resolve(root, relative);
  if (!contained(root, file)) throw Error("Unity 관리 경로가 프로젝트 밖을 가리킵니다.");
  let ancestor = file;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const actual = fs.realpathSync(ancestor);
  if (actual !== root && !contained(root, actual)) throw Error("Unity 관리 폴더의 링크가 프로젝트 밖을 가리킵니다.");
  return file;
}
/** The first bytes of a small text file: enough for the GUID line of a .meta file. */
function head(file: string, bytes = 512): string {
  const handle = fs.openSync(file, "r");
  try { const buffer = Buffer.alloc(bytes); return buffer.subarray(0, fs.readSync(handle, buffer, 0, bytes, 0)).toString("utf8"); }
  finally { fs.closeSync(handle); }
}
function files(root: string, max = 60000): string[] {
  if (!fs.existsSync(root)) return [];
  const result: string[] = [];
  const walk = (folder: string) => {
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(folder, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { result.push(p); if (result.length > max) throw Error("Unity 파일 검사 범위를 초과했습니다."); }
    }
  };
  walk(root); return result;
}
function pipelineRef(text: string, key: string) {
  const value = text.match(new RegExp("(?:^|\\n)\\s*" + key + ":\\s*\\{([^}]+)\\}"))?.[1];
  if (!value) return undefined;
  if (/fileID:\s*0(?:\s|,|$)/.test(value)) return null;
  return value.match(/guid:\s*([a-f\d]{32})/i)?.[1].toLowerCase();
}

/** LF-normalized SHA-256 of every bridge this app has shipped. An exact match is our own file, never user code. */
const SHIPPED_BRIDGES = new Set([
  "0ff0ae51a2166d081002d4491090aa733717e91b539d95fcba03e3b4d10c81a4","2b426ae4e4bd5c4b8e8294380bb2ec1405b3eca4cf53469517db9d4f0cee1ff0",
  "3d7ee9345359f96f0ed842e3d60883c3769ab514c88a371051a5898921daf85f","5794f4c9d316a3344df50b343ec523bb3ca0e11c0d89ab6cc2ad75b84787586b",
  "59e9be523bbad12b717ab4538a609b9488430d0bec8d9702b8c59774585c082e","5f0c2d3cd1301ca5e4188b3f07ac3eaa9b672640fec66f26a7c3ab51a95e352d",
  "800367cec03b208ded5a8d0f2b48706dd442e17f4c15e2a2401266ad97b6ab6a","a7fc362c45b55c028760b83d849ca8c6bc8d399a00e7f045bf379c2d114a65f8",
  "de1bcf211f410a75de9f9087042f5158b51954b4aced813d1b8b24e58fe12378",
]);
function bridgeInstalledByApp(file: string, records: string[]): boolean {
  const current = sha(file);
  if (records.some(record => { try { return json(record).sha256 === current; } catch { return false; } })) return true;
  return SHIPPED_BRIDGES.has(digest(fs.readFileSync(file, "utf8").replaceAll(String.fromCharCode(13), "")));
}
/** Reads the PC target without changing project settings or relying on installed package names alone. */
export function readUnityTarget(projectPath: string): UnityTargetProfile {
  const root = fs.realpathSync(projectPath), warnings: string[] = [];
  const versionFile = safePath(root, "ProjectSettings/ProjectVersion.txt");
  const version = read(versionFile).match(/^m_EditorVersion:\s*(\S+)/m)?.[1];
  if (!version || !fs.statSync(safePath(root, "Assets")).isDirectory()) throw Error("올바른 Unity 프로젝트를 선택하세요.");
  const graphicFile = safePath(root, "ProjectSettings/GraphicsSettings.asset");
  const qualityFile = safePath(root, "ProjectSettings/QualitySettings.asset");
  const packageFile = safePath(root, "Packages/manifest.json");
  const graphics = fs.existsSync(graphicFile) ? read(graphicFile) : "";
  const quality = fs.existsSync(qualityFile) ? read(qualityFile) : "";
  const packageData = fs.existsSync(packageFile) ? json(packageFile) : {};
  const packages: Record<string, string> = Object.fromEntries(Object.entries(packageData.dependencies ?? {}).filter((e): e is [string,string] => typeof e[1] === "string").sort(([a],[b]) => a.localeCompare(b)));
  const groups = quality.split(/\n  - serializedVersion:/).slice(1);
  const pcIndex = quality.match(/m_PerPlatformDefaultQuality:[\s\S]*?\n    Standalone:\s*(\d+)/)?.[1];
  const currentIndex = quality.match(/m_CurrentQuality:\s*(\d+)/)?.[1];
  const index = Number(pcIndex ?? currentIndex ?? 0);
  if (pcIndex === undefined && quality) warnings.push("PC 기본 품질 설정이 없어 현재 편집기 품질 설정을 읽었습니다.");
  const qualityGuid = groups[index] ? pipelineRef(groups[index], "customRenderPipeline") : null;
  const graphicsGuid = pipelineRef(graphics, "m_CustomRenderPipeline");
  const guid = qualityGuid || graphicsGuid;
  let pipeline: UnityTargetProfile["pipeline"] = "unknown";
  const evidence: { path: string; sha256: string }[] = [];
  if (graphicsGuid === null && !qualityGuid) pipeline = "builtin";
  else if (guid) {
    const candidates = [...files(safePath(root, "Assets"), 300000), ...files(safePath(root, "Packages"), 300000)];
    const wanted = new RegExp("^guid:\\s*" + guid + "\\s*$", "m");
    const matches = candidates.filter(f => f.endsWith(".asset.meta") && wanted.test(head(f)));
    if (matches.length === 1) {
      const asset = matches[0].slice(0, -5);
      safePath(root, path.relative(root, asset));
      if (fs.existsSync(asset)) {
        const content = read(asset);
        evidence.push({ path: slash(path.relative(root, asset)), sha256: sha(asset) });
        if (/m_RendererDataList:/.test(content) || /UniversalRenderPipelineAsset/.test(content)) pipeline = "urp";
        else if (/HDRenderPipelineAsset/.test(content) || /m_RenderPipelineResources:/.test(content) && /m_RenderPipelineRayTracingResources:/.test(content)) pipeline = "hdrp";
      }
    }
    if (pipeline === "unknown") warnings.push("지정된 렌더 파이프라인 GUID의 에셋 종류를 확인하지 못했습니다.");
  } else if (pipeline === "unknown") warnings.push("렌더 파이프라인 설정을 읽지 못했습니다. Built-in으로 추정하지 않습니다.");
  const lockFile = safePath(root, "Packages/packages-lock.json");
  const legacyRawFingerprint = digest(JSON.stringify({ root: root.toLowerCase(), version, graphics, quality, packages, packageLock: fs.existsSync(lockFile) ? sha(lockFile) : null, evidence, platform: "pc" }));
  const playerFile=safePath(root,'ProjectSettings/ProjectSettings.asset');
  const playerSettingsSha256=fs.existsSync(playerFile)?sha(playerFile):null;
  const activeColorSpace=playerSettingsSha256?serializedUnityColorSpace(read(playerFile)):undefined;
  const graphicsRaw=fs.existsSync(graphicFile)?fs.readFileSync(graphicFile,'utf8'):'';
  const normalized=activeColorSpace?normalizeUnityLinearIntensity(graphicsRaw,activeColorSpace):undefined;
  let lockedUrp:unknown;try{if(fs.existsSync(lockFile))lockedUrp=json(lockFile).dependencies?.['com.unity.render-pipelines.universal']?.version;}catch{/* Unreadable version evidence disables normalization; raw fingerprint remains strict. */}
  const profilePolicy:UnityTargetProfilePolicy|undefined=pipeline==='urp'&&packages['com.unity.render-pipelines.universal']==='17.3.0'&&(!fs.existsSync(lockFile)||lockedUrp==='17.3.0')&&activeColorSpace&&playerSettingsSha256&&normalized!==undefined?{schemaVersion:1,kind:'urp-linear-intensity-v1',urpVersion:'17.3.0',activeColorSpace,playerSettingsSha256}:undefined;
  if(pipeline==='urp'&&!profilePolicy)warnings.push('색공간·URP 버전의 제한된 정규화 근거가 없어 대상 설정 원문을 엄격하게 비교합니다.');
  const fingerprint=digest(JSON.stringify({fingerprintVersion:2,root:root.toLowerCase(),version,graphics:profilePolicy?normalized:graphicsRaw,quality:fs.existsSync(qualityFile)?fs.readFileSync(qualityFile,'utf8'):'',packages,packageManifestSha256:fs.existsSync(packageFile)?sha(packageFile):null,packageLock:fs.existsSync(lockFile)?sha(lockFile):null,evidence,platform:'pc',playerSettingsSha256,activeColorSpace:activeColorSpace??null,profilePolicy:profilePolicy??null}));
  return { id: "unity-" + digest(root.toLowerCase()).slice(0,24), projectPath: root, unityVersion: version, pipeline, platform: "pc", packages, inspectedAt: new Date().toISOString(), fingerprint,fingerprintVersion:2,legacyRawFingerprint,...(activeColorSpace?{activeColorSpace}:{}),...(profilePolicy?{profilePolicy}:{}),warnings };
}

type Input = GraphicsFile & { absolute: string; versionId: string };
type Output = { source: string; destination: string; sha256: string; bytes: number; kind: string };
export type GraphicsUnityOptimization = { lodEnabled:boolean; lodRatio:number; collider:"none"|"box"|"mesh"|"convex"; deliveryTextureSize:number; deliveryCompression:"none"|"normal" };
export function graphicsUnityOptimization(settings:GraphicsObject["settings"]):GraphicsUnityOptimization {
  if(settings.lodEnabled!==undefined&&typeof settings.lodEnabled!=="boolean")throw Error("LOD 사용 여부는 참/거짓이어야 합니다.");
  const lodRatio=Number(settings.lodRatio??.5),collider=String(settings.collider??"none"),deliveryTextureSize=Number(settings.deliveryTextureSize??0),deliveryCompression=String(settings.deliveryCompression??"none");
  if(!Number.isFinite(lodRatio)||lodRatio<.05||lodRatio>.95)throw Error("LOD 비율은 0.05–0.95입니다.");
  if(!["none","box","mesh","convex"].includes(collider))throw Error("지원하는 충돌체는 none/box/mesh/convex입니다.");
  if(![0,256,512,1024,2048,4096,8192,16384].includes(deliveryTextureSize))throw Error("Unity 전달 텍스처 크기는 원본(0) 또는 256–16384의 2제곱 크기입니다.");
  if(!["none","normal"].includes(deliveryCompression))throw Error("지원하는 Unity 전달 압축은 none/normal입니다.");
  return {lodEnabled:settings.lodEnabled===true,lodRatio,collider:collider as GraphicsUnityOptimization["collider"],deliveryTextureSize,deliveryCompression:deliveryCompression as "none"|"normal"};
}
export function validateUnityClipSettings(versions:AssetVersion[], supplied:UnityClipSettings[] = []):UnityClipSettings[] {
  if(!Array.isArray(supplied)||new Set(supplied.map(v=>v.versionId)).size!==supplied.length||new Set(supplied.map(v=>v.name)).size!==supplied.length)throw Error("Unity 클립 설정의 버전·이름이 중복되거나 잘못됐습니다.");
  const animations=versions.filter(v=>v.role==="animation");
  for(const clip of supplied){
    const version=animations.find(v=>v.id===clip.versionId);
    if(!version||clip.name!==version.slot||!isGraphicsClipName(clip.name)||typeof clip.loop!=="boolean"||typeof clip.rootMotion!=="boolean"||typeof clip.fps!=="number"||!Number.isFinite(clip.fps)||clip.fps<1||clip.fps>120)throw Error("Unity 클립 설정은 선택한 정확한 버전·이름·반복·루트 모션·FPS와 일치해야 합니다.");
  }
  if(animations.some(v=>v.provenance.type==="codex"&&!supplied.some(clip=>clip.versionId===v.id)))throw Error("앱에서 생성한 동작의 저장된 반복·루트 모션·FPS 계약이 없습니다. 현재 설정으로 추정하지 않습니다.");
  return supplied.map(clip=>({versionId:clip.versionId,name:clip.name,loop:clip.loop,rootMotion:clip.rootMotion,fps:clip.fps})).sort((a,b)=>a.name.localeCompare(b.name));
}
type QueueRequest = {
  schemaVersion: number; requestId: string; objectId: string; objectName: string;
  destination: string; resultPath: string; profileFingerprint: string; unityVersion: string;
  pipeline: string; converterVersion: string; structure: string; rigType: string;
  mode: string; files: Output[]; expectedClips: string[]; sources: { path: string; sha256: string }[];
  profileFiles: { path: string; sha256: string; normalizedSha256?:string;absent?:boolean }[]; profileFingerprintVersion?:2;profilePolicy?:UnityTargetProfilePolicy;spritePixelsPerUnit: number; materialManifest?: string; optimization?:GraphicsUnityOptimization; clipSettings?:UnityClipSettings[];
  physicalSize?:PhysicalSize;
  rigContract?:UnityRigContract;
};
function assertRequestBinding(root:string, delivery:UnityDelivery, q:QueueRequest) {
  if(q.rigContract&&q.rigContract.rigType!==q.rigType)throw Error("Unity 리그 종류가 고정 계약과 다릅니다.");
  if(q.rigType==='humanoid' && (!q.rigContract || q.rigContract.rigType!==q.rigType))throw Error("Humanoid 요청의 고정 리그 계약이 없습니다.");
  if(q.rigContract?.rigType==='humanoid'){
    const evidence=q.files.find(file=>file.destination===delivery.destination+"/Generated/rig.json");
    const file=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/rig.json`);
    if(!evidence||sha(file)!==evidence.sha256||JSON.stringify(json(file).contract)!==JSON.stringify(q.rigContract))throw Error("Humanoid 리그 계약이 원본 검사 기록과 다릅니다.");
  }
  if(q.files?.some(file=>file.destination===delivery.destination+"/Generated/materials.json") && q.materialManifest!==delivery.destination+"/Generated/materials.json")throw Error("Unity 재질 역할 manifest 연결이 고정 요청과 다릅니다.");
  const expectedResult=safePath(root,`Library/PartsmithGraphicsResults/${delivery.id}.json`);
  const samePath=(a:string,b:string)=>process.platform==="win32"?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
  if(q.requestId!==delivery.id||q.objectId!==delivery.objectId||q.profileFingerprint!==delivery.profileFingerprint||q.converterVersion!==delivery.converterVersion||q.destination!==delivery.destination||typeof q.resultPath!=="string"||!samePath(q.resultPath,expectedResult))throw Error("Unity 요청과 고정한 전달·대상 프로젝트 정보가 다릅니다.");
  if(!Array.isArray(q.files)||!q.files.length||!Array.isArray(delivery.files)||q.files.length!==delivery.files.length)throw Error("Unity 전달 파일 목록이 고정 요청과 다릅니다.");
  for(const output of q.files){
    const matches=delivery.files.filter(file=>file.path===output.destination);
    if(matches.length!==1||matches[0].sha256!==output.sha256||matches[0].bytes!==output.bytes||matches[0].kind!==output.kind)throw Error("Unity 전달 파일의 경로·해시·크기가 고정 요청과 다릅니다.");
  }
  const optimizationFile=q.files.find(file=>file.destination===delivery.destination+"/Generated/optimization.json");
  if(optimizationFile){
    const file=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/optimization.json`);
    if(sha(file)!==optimizationFile.sha256||JSON.stringify(graphicsUnityOptimization(json(file).settings??{}))!==JSON.stringify(graphicsUnityOptimization(q.optimization??{})))throw Error("Unity 최적화 옵션이 고정된 파생 결과와 다릅니다.");
  }
  const animationFile=q.files.find(file=>file.destination===delivery.destination+"/Generated/animation.json");
  if(animationFile){
    const file=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/animation.json`);
    if(sha(file)!==animationFile.sha256||JSON.stringify(json(file).clipSettings??[])!==JSON.stringify(q.clipSettings??[]))throw Error("Unity 동작 설정이 고정된 원본 검사 기록과 다릅니다.");
  }else if(q.clipSettings?.length)throw Error("Unity 동작 설정에 대응하는 원본 검사 기록이 없습니다.");
  if(q.physicalSize){
    const evidence=q.files.find(file=>file.destination===delivery.destination+"/Generated/physical-size.json");
    const file=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/physical-size.json`);
    if(!evidence||sha(file)!==evidence.sha256||JSON.stringify(normalizePhysicalSize(json(file).settings))!==JSON.stringify(normalizePhysicalSize(q.physicalSize)))throw Error("Unity 실제 크기 설정이 고정된 원본 치수 검사와 다릅니다.");
  }
}
export type PrepareUnityDeliveryArgs = { projectRoot: string; object: GraphicsObject; versions: AssetVersion[]; profile: UnityTargetProfile; blenderPath: string; resources: string; signal?: AbortSignal; clipSettings?:UnityClipSettings[]; rigContract?:UnityRigContract; approvedTaskId?: string; recoveryOnly?: boolean };
const UNITY_CANCELLED = "사용자가 Unity 대기 요청을 취소했습니다. 이미 시작한 가져오기는 되돌리지 않으며 생성된 에셋은 보존합니다.";
const attemptId = (contentId:string,taskId:string) => digest(JSON.stringify({contentId,approvedTaskId:taskId})).slice(0,32);
function bridgeCancellationError(value:unknown):boolean {
  if(typeof value!=="string"||value.length>8192)return false;
  const lines=value.replace(/\r\n/g,"\n").trimEnd().split("\n");
  // The unchanged C# bridge persists Exception.ToString(), including its stack.
  // Match its exact exception first line, never a substring in another failure.
  return (lines[0]==="Delivery cancelled before import"||lines[0]==="System.Exception: Delivery cancelled before import")&&lines.length<=33&&lines.slice(1).every(line=>/^\s+at \S.*$/.test(line));
}
/** ARP's native controllers are editable sources, not a game export skeleton. */
export function autoRigUnityExport(version: AssetVersion, versions: AssetVersion[], settings: GraphicsObject['settings'], contract?: UnityRigContract): GraphicsFile | undefined {
  if(!version.autoRig&&contract?.exportPolicy!=='auto-rig-fbx')return undefined;
  if(version.role!=='rig'||!version.autoRig)throw Error('자동 리그 수정본의 검증된 FBX가 없습니다. 해당 수정본을 다시 검사·내보내세요.');
  const meta=version.autoRig, output=meta.exportFbx;
  const frozen=validateUnityRigContract([version],meta.contract);
  if(!contract||contract.schemaVersion!==2||contract.versionId!==version.id||JSON.stringify({...frozen,exportPolicy:'auto-rig-fbx'})!==JSON.stringify({...contract,exportPolicy:'auto-rig-fbx'}))throw Error('자동 리그의 정확한 Unity 본 매핑 계약이 필요합니다.');
  if(!output||! /\.fbx$/i.test(output.path)||version.files.filter(file=>file.path===output.path&&file.sha256===output.sha256&&file.bytes===output.bytes&&file.kind===output.kind).length!==1)throw Error('자동 리그의 검증된 FBX 출력이 없거나 변경됐습니다.');
  const size=normalizePhysicalSize(settings.physicalSize);
  if(versions.length!==1||versions.some(item=>item.role==='animation')||graphicsUnityOptimization(settings).lodEnabled||size.mode!=='keep'||size.pivot!=='keep')throw Error('자동 리그는 검증된 FBX 그대로 전달합니다. 동작 합성·LOD·크기 또는 피벗 변경은 아직 지원하지 않습니다.');
  return output;
}
const busy = new Set<string>();
const objectFolder = (id: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : "object-" + digest(id).slice(0,24);
function validateSources(projectRoot: string, object: GraphicsObject, versions: AssetVersion[]): Input[] {
  const root = fs.realpathSync(projectRoot);
  if (!versions.length || new Set(versions.map(v=>v.id)).size !== versions.length) throw Error("Unity에 보낼 정확한 버전이 필요합니다.");
  return versions.flatMap(v => {
    if (v.objectId !== object.id) throw Error("다른 오브젝트의 버전을 Unity 원본으로 사용할 수 없습니다.");
    return v.files.filter(isGraphicsProductionFile).map(f => {
      const absolute = safePath(root, f.path);
      if (!fs.statSync(absolute).isFile() || !/^[a-f\d]{64}$/.test(f.sha256) || fs.statSync(absolute).size !== f.bytes || sha(absolute) !== f.sha256) throw Error("Unity 원본의 해시·크기·경로가 변경됐습니다: " + f.path);
      return { ...f, absolute, versionId: v.id };
    });
  });
}
function profileFiles(root: string,profile:UnityTargetProfile) {
  const base = ["ProjectSettings/ProjectVersion.txt", "ProjectSettings/GraphicsSettings.asset", "ProjectSettings/QualitySettings.asset", "Packages/manifest.json", "Packages/packages-lock.json"];
  const graphics = read(safePath(root,"ProjectSettings/GraphicsSettings.asset"));
  const quality = read(safePath(root,"ProjectSettings/QualitySettings.asset"));
  const guids = new Set([...graphics.matchAll(/m_CustomRenderPipeline:\s*\{[^}]*guid:\s*([a-f\d]{32})/gi), ...quality.matchAll(/customRenderPipeline:\s*\{[^}]*guid:\s*([a-f\d]{32})/gi)].map(m=>m[1]));
  for (const file of [...files(safePath(root,"Assets")),...files(safePath(root,"Packages"))]) if (file.endsWith(".meta")) { const guid = read(file).match(/^guid:\s*([a-f\d]{32})/m)?.[1]; if(guid && guids.has(guid)) base.push(slash(path.relative(root,file.slice(0,-5))),slash(path.relative(root,file))); }
  base.push('ProjectSettings/ProjectSettings.asset');
  return [...new Set(base)].filter(p=>p==='ProjectSettings/ProjectSettings.asset'||fs.existsSync(safePath(root,p))).map(p=>{
    const file=safePath(root,p);if(!fs.existsSync(file))return {path:p,sha256:'',absent:true};
    const normalized=p==='ProjectSettings/GraphicsSettings.asset'&&profile.profilePolicy?normalizeUnityLinearIntensity(fs.readFileSync(file,'utf8'),profile.profilePolicy.activeColorSpace):undefined;
    return {path:p,sha256:sha(file),...(normalized!==undefined?{normalizedSha256:digest(normalized)}:{})};
  });
}

/** Same restricted policy as the Editor's pre-import check; raw SHA remains frozen separately. */
export function unityProfileInventoryMatches(root:string,q:Pick<QueueRequest,'profileFiles'|'profileFingerprintVersion'|'profilePolicy'|'pipeline'>):boolean {
  const inventory=q.profileFiles,policy=q.profilePolicy;
  if(!Array.isArray(inventory)||new Set(inventory.map(f=>f.path)).size!==inventory.length)return false;
  if(q.profileFingerprintVersion!==undefined&&q.profileFingerprintVersion!==2)return false;
  if(q.profileFingerprintVersion===2&&['ProjectSettings/ProjectVersion.txt','ProjectSettings/GraphicsSettings.asset','ProjectSettings/QualitySettings.asset','Packages/manifest.json','ProjectSettings/ProjectSettings.asset'].some(p=>!inventory.some(f=>f.path===p)))return false;
  if(policy!==undefined){
    if(q.profileFingerprintVersion!==2||q.pipeline!=='urp'||!validUnityTargetProfilePolicy(policy))return false;
    const player=inventory.filter(f=>f.path==='ProjectSettings/ProjectSettings.asset');
    if(player.length!==1||player[0].absent||player[0].sha256!==policy.playerSettingsSha256)return false;
    const file=safePath(root,player[0].path);
    if(!fs.existsSync(file)||sha(file)!==policy.playerSettingsSha256||serializedUnityColorSpace(read(file))!==policy.activeColorSpace)return false;
    const packageFile=safePath(root,'Packages/manifest.json'),lockFile=safePath(root,'Packages/packages-lock.json');
    if(!fs.existsSync(packageFile)||json(packageFile).dependencies?.['com.unity.render-pipelines.universal']!=='17.3.0'||fs.existsSync(lockFile)&&json(lockFile).dependencies?.['com.unity.render-pipelines.universal']?.version!=='17.3.0')return false;
    if(inventory.filter(f=>f.path==='ProjectSettings/GraphicsSettings.asset'&&f.normalizedSha256&&/^[a-f\d]{64}$/.test(f.normalizedSha256)).length!==1)return false;
  }
  for(const f of inventory){
    const file=safePath(root,f.path);
    if(f.absent){if(q.profileFingerprintVersion!==2||f.path!=='ProjectSettings/ProjectSettings.asset'||f.sha256!==''||f.normalizedSha256!==undefined||fs.existsSync(file))return false;continue;}
    if(!fs.existsSync(file)||!/^[a-f\d]{64}$/.test(f.sha256))return false;
    if(f.normalizedSha256!==undefined){
      if(!policy||f.path!=='ProjectSettings/GraphicsSettings.asset')return false;
      const raw=fs.readFileSync(file,'utf8'),normalized=normalizeUnityLinearIntensity(raw,policy.activeColorSpace);
      if(normalized===undefined||digest(normalized)!==f.normalizedSha256||!['gamma','linear'].some(c=>digest(normalizeUnityLinearIntensity(raw,c as 'gamma'|'linear')!)===f.sha256))return false;
    }else if(sha(file)!==f.sha256)return false;
  }
  return true;
}

/** Pending imports need only their small frozen profile inventory, not an Assets tree walk. */
function pendingProfileMatches(root:string, delivery:UnityDelivery):boolean {
  const requestPath=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/request.json`);
  if(!fs.existsSync(requestPath))return unityTargetProfileMatches(readUnityTarget(root),{fingerprint:delivery.profileFingerprint});
  const q=profileRequest(requestPath);
  assertRequestBinding(root,delivery,q);
  const inventory=q.profileFiles;
  const required=["ProjectSettings/ProjectVersion.txt","ProjectSettings/GraphicsSettings.asset","ProjectSettings/QualitySettings.asset","Packages/manifest.json"];
  // Older requests lack GUID metadata. Keep their complete profile check until explicitly prepared anew.
  if(!Array.isArray(inventory)||required.some(p=>!inventory.some(f=>f.path===p))||(q.pipeline!=="builtin"&&!inventory.some(f=>f.path.endsWith(".meta"))))return q.profileFingerprintVersion===undefined&&!q.profilePolicy&&unityTargetProfileMatches(readUnityTarget(root),{fingerprint:delivery.profileFingerprint});
  return unityProfileInventoryMatches(root,q);
}

/** Freezes and stages exact source bytes, then queues import only. Never enters Play Mode. */
export async function prepareUnityDelivery(a: PrepareUnityDeliveryArgs): Promise<UnityDelivery> {
  a.signal?.throwIfAborted();
  if(a.approvedTaskId!==undefined&&!/^[a-zA-Z0-9_-]{1,160}$/.test(a.approvedTaskId))throw Error("새 Unity 작업 승인 식별자가 잘못됐습니다.");
  const target = readUnityTarget(a.profile.projectPath), root = target.projectPath;
  if (a.profile.fingerprintVersion!==2||!unityTargetProfileMatches(target,a.profile)||a.profile.platform !== "pc") throw Error("Unity 대상 설정이 바뀌었습니다. 프로젝트를 다시 확인하세요.");
  if (target.pipeline === "unknown") throw Error("렌더 파이프라인을 확인한 뒤 Unity로 보낼 수 있습니다.");
  const inputs = validateSources(a.projectRoot, a.object, a.versions);
  const sprite = a.object.kind === "sprite" || a.object.kind === "ui";
  const optimization=graphicsUnityOptimization(a.object.settings);
  const physicalSize=normalizePhysicalSize(a.object.settings.physicalSize);
  if(sprite&&(optimization.lodEnabled||optimization.collider!=="none"))throw Error("스프라이트 전달은 3D LOD·충돌체를 지원하지 않습니다.");
  const models = inputs.filter(i=>/\.(fbx|blend|glb|obj)$/i.test(i.path));
  // A version may contain preview GLB beside its editable/native source.
  const preferred = a.versions.map(v=>{
    const autoExport=autoRigUnityExport(v,a.versions,a.object.settings,a.rigContract);
    if(autoExport){
      const selected=models.find(input=>input.versionId===v.id&&input.path===autoExport.path&&input.sha256===autoExport.sha256);
      if(!selected)throw Error('자동 리그 FBX가 검증된 Unity 입력에 없습니다.');
      return selected;
    }
    const ranked=models.filter(m=>m.versionId===v.id).sort((x,y)=>[".blend",".fbx",".glb",".obj"].indexOf(path.extname(x.path).toLowerCase())-[".blend",".fbx",".glb",".obj"].indexOf(path.extname(y.path).toLowerCase()));
    if(ranked.length>1 && path.extname(ranked[0].path).toLowerCase()===path.extname(ranked[1].path).toLowerCase())throw Error("같은 형식의 원본 모델이 여러 개입니다. Unity에 보낼 원본 하나를 지정하세요.");
    return ranked[0];
  }).filter(Boolean);
  const images = inputs.filter(i=>/\.(png|jpe?g|tga)$/i.test(i.path));
  const combine = !sprite && a.versions.length > 1;
  const rigs = a.versions.filter(v=>v.role==="rig" && v.slot==="main");
  const clips = a.versions.filter(v=>v.role==="animation");
  if(combine && (rigs.length!==1 || !clips.length || rigs.length+clips.length!==a.versions.length || preferred.length!==a.versions.length))
    throw Error("여러 버전의 Unity 전달은 채택한 리그 한 개와 이름을 지정한 동작 클립을 지원합니다. 별도 재질은 리그 원본에 포함해야 합니다.");
  if(combine && (a.versions.some(v=>a.object.accepted[`${v.role}:${v.slot}`]!==v.id) || new Set(clips.map(v=>v.slot)).size!==clips.length))
    throw Error("Unity로 보낼 리그와 각 동작 클립의 정확한 버전을 먼저 채택하세요.");
  if(combine && (preferred.some(input=>path.extname(input.path).toLowerCase()!==".blend") || clips.some(v=>!v.slot.trim() || v.slot==="main")))
    throw Error("리그·클립 합성은 원본 BLEND와 정확한 Action 이름의 클립 슬롯이 필요합니다.");
  const clipSettings=validateUnityClipSettings(a.versions,a.clipSettings);
  const source = sprite ? images[0] : combine ? preferred.find(input=>input.versionId===rigs[0].id) : preferred[0];
  if (!source || (sprite ? images.length !== 1 || a.versions.length!==1 : !combine && preferred.length !== 1)) throw Error(sprite ? "현재 Unity 스프라이트 출력은 PNG/JPEG/TGA 이미지 한 개를 지원합니다." : "Unity에 보낼 원본 모델 버전 한 개를 지정하세요.");
  const rigContract=validateUnityRigContract(a.versions,a.rigContract);
  // A static model (no rig version) always goes as a plain mesh, whatever the rig setting says.
  // Humanoid still needs a frozen bone contract; names are never guessed.
  if(!rigContract && a.object.settings.unityRigType==='humanoid' && rigs.length)throw Error("이 리그에는 Humanoid 본 매핑 기록이 없어요. 리그 종류를 Generic으로 바꾸거나 앱에서 리깅한 리그를 사용하세요.");
  const rigType = rigContract?.rigType ?? "generic";
  const spritePixelsPerUnit = Number(a.object.settings.spritePixelsPerUnit ?? 100);
  if (!Number.isFinite(spritePixelsPerUnit) || spritePixelsPerUnit < 1 || spritePixelsPerUnit > 10000) throw Error("스프라이트 단위를 확인하세요.");
  const bridgeSource = path.join(a.resources,"unity/Editor/PartsmithGraphicsBridge.cs");
  const converterSource = path.join(a.resources,"blender/graphics_prepare.py");
  const combineSource = path.join(a.resources,"blender/graphics_combine.py");
  const converterVersion = GRAPHICS_UNITY_CONVERTER + "-" + digest(fs.readFileSync(path.join(a.resources,"blender/graphics_humanoid.py"))).slice(0,12) + "-" + digest(fs.readFileSync(bridgeSource)).slice(0,12) + "-" + digest(fs.readFileSync(converterSource)).slice(0,12) + "-" + digest(fs.readFileSync(path.join(a.resources,"blender/graphics_size.py"))).slice(0,12) + (combine ? "-" + digest(fs.readFileSync(combineSource)).slice(0,12) : "");
  const identity = digest(JSON.stringify({ objectId:a.object.id, versionIds:a.versions.map(v=>v.id), inputs:inputs.map(i=>({path:i.path,sha256:i.sha256})), ...(combine?{clips:clips.map(v=>({versionId:v.id,action:v.slot})),rigVersion:rigs[0].id}:{}), profile:target.fingerprint, converterVersion, rigType, rigContract, sprite, spritePixelsPerUnit,optimization,clipSettings,physicalSize }));
  const id = identity.slice(0,32), dest = `Assets/PartsmithGraphics/${objectFolder(a.object.id)}`;
  const staging = safePath(root,`Library/PartsmithGraphicsStaging/${id}`);
  const deliveryFile = safePath(root,`Library/PartsmithGraphicsStaging/${id}/delivery.json`);
  const queue = safePath(root,`Library/PartsmithGraphicsInbox/${id}.json`);
  const resultPath = safePath(root,`Library/PartsmithGraphicsResults/${id}.json`);
  const latestFile=path.join(staging,"latest-attempt.json");
  const cachedDelivery=():UnityDelivery|undefined=>{
    let selected=id;
    if(fs.existsSync(latestFile)){
      const index=json(latestFile);
      if(index.schemaVersion!==1||index.contentId!==id||typeof index.approvedTaskId!=="string"||!/^[a-zA-Z0-9_-]{1,160}$/.test(index.approvedTaskId)||index.id!==attemptId(id,index.approvedTaskId))throw Error("Unity 전달 시도 연결 기록이 다릅니다.");
      selected=index.id;
    }
    const file=safePath(root,`Library/PartsmithGraphicsStaging/${selected}/delivery.json`);
    if(!fs.existsSync(file)){if(selected!==id)throw Error("저장된 Unity 전달 시도가 없습니다.");return;}
    const cached=json(file) as UnityDelivery;
    if(cached.id!==selected||cached.objectId!==a.object.id||cached.profileFingerprint!==target.fingerprint||cached.converterVersion!==converterVersion||cached.destination!==dest||JSON.stringify(cached.versionIds)!==JSON.stringify(a.versions.map(v=>v.id))||selected!==id&&(cached.contentId!==id||!cached.approvedTaskId||attemptId(id,cached.approvedTaskId)!==selected))throw Error("저장된 Unity 전달 기록이 현재 고정 입력·대상과 다릅니다.");
    return cached;
  };
  const cached=cachedDelivery();
  if (cached) {
    const inspected=inspectUnityDelivery(root,cached);
    if(a.recoveryOnly||!a.approvedTaskId||cached.approvedTaskId===a.approvedTaskId)return inspected;
    let ancestor=cached;const seen=new Set<string>();
    while(ancestor.retryOf){
      if(seen.has(ancestor.id)||seen.size>1000||!/^[a-f\d]{32}$/.test(ancestor.retryOf))throw Error("Unity 전달 시도 이력이 잘못됐습니다.");seen.add(ancestor.id);
      const previousId=ancestor.retryOf;ancestor=json(safePath(root,`Library/PartsmithGraphicsStaging/${previousId}/delivery.json`));
      if(ancestor.id!==previousId||ancestor.objectId!==a.object.id||ancestor.profileFingerprint!==target.fingerprint||ancestor.converterVersion!==converterVersion||ancestor.destination!==dest||JSON.stringify(ancestor.versionIds)!==JSON.stringify(cached.versionIds)||ancestor.id!==id&&(ancestor.contentId!==id||!ancestor.approvedTaskId||attemptId(id,ancestor.approvedTaskId)!==ancestor.id))throw Error("Unity 전달 시도 이력이 다른 입력을 가리킵니다.");
      if(ancestor.approvedTaskId===a.approvedTaskId)return inspectUnityDelivery(root,ancestor);
    }
    if(inspected.status!=="failed")return inspected;
    const retryable=(saved:UnityDelivery,current:UnityDelivery)=>{
      const cancellation=safePath(root,`Library/PartsmithGraphicsStaging/${saved.id}/cancelled.json`),receipt=safePath(root,`Library/PartsmithGraphicsResults/${saved.id}.json`);
      if(current.status!=="failed"||!fs.existsSync(cancellation)||json(cancellation).requestId!==saved.id||!Number.isFinite(Date.parse(json(cancellation).cancelledAt))||saved.errors.some(e=>e!==UNITY_CANCELLED)||current.errors.some(e=>e!==UNITY_CANCELLED&&!bridgeCancellationError(e)))return false;
      if(fs.existsSync(receipt)){const r=json(receipt);if(r.status!=="failed"||!Array.isArray(r.errors)||r.errors.length!==1||!bridgeCancellationError(r.errors[0]))return false;}
      return true;
    };
    // A user cancellation is the sole retryable terminal state. Failure text alone is not authority.
    if(!retryable(cached,inspected))return inspected;
    if(busy.has(root))throw Error("이 Unity 프로젝트의 다른 전달 작업을 처리 중입니다.");
    busy.add(root);let retryLock:number|undefined;
    const lockPath=safePath(root,"Library/PartsmithGraphicsPreparation.lock");
    try{
      try{retryLock=fs.openSync(lockPath,"wx");fs.writeFileSync(retryLock,JSON.stringify({pid:process.pid,id:cached.id}));}catch{throw Error("Unity 전달 잠금이 있습니다. 다른 작업이 끝났는지 확인하세요.");}
      const latest=cachedDelivery();if(!latest||latest.id!==cached.id)return latest?inspectUnityDelivery(root,latest):inspected;
      const current=inspectUnityDelivery(root,latest);if(!retryable(latest,current))return current;
      const oldStage=safePath(root,`Library/PartsmithGraphicsStaging/${cached.id}`),request=profileRequest(path.join(oldStage,"request.json"));assertRequestBinding(root,cached,request);
      if(JSON.stringify(request.sources)!==JSON.stringify(inputs.map(i=>({path:i.absolute,sha256:i.sha256}))))throw Error("취소된 Unity 요청의 원본 목록이 다릅니다.");
      const inbox=safePath(root,"Library/PartsmithGraphicsInbox");if(files(inbox).some(f=>f.endsWith(".json")))throw Error("이미 대기 중인 Unity 전달이 있습니다. 먼저 기존 결과를 확인하세요.");
      const bridge=safePath(root,"Assets/PartsmithGraphicsBridge/Editor/PartsmithGraphicsBridge.cs");if(!fs.existsSync(bridge)||sha(bridge)!==sha(bridgeSource))throw Error("Unity 브리지 변경을 보존했습니다. 취소 요청을 재전송하지 않습니다.");
      const generated=safePath(root,dest+"/Generated"),manifest=safePath(root,dest+"/Generated/partsmith-manifest.json");
      if(files(generated).length&&!fs.existsSync(manifest))throw Error("출처 기록 없는 Generated 폴더를 보존했습니다.");
      if(fs.existsSync(manifest)){const prior=json(manifest);if(prior.objectId!==cached.objectId||prior.structure!==request.structure)throw Error("기존 Unity 출력 구조가 다릅니다.");for(const f of prior.files??[])if(sha(safePath(root,f.path))!==f.sha256)throw Error("외부에서 변경된 Generated 파일을 보존했습니다.");}
      const nextId=attemptId(id,a.approvedTaskId),nextStage=safePath(root,`Library/PartsmithGraphicsStaging/${nextId}`);
      // A crash after staging must never authorize a replay of the same approved task.
      const already=path.join(nextStage,"delivery.json");if(fs.existsSync(already)){const prior=json(already);if(prior.id!==nextId||prior.contentId!==id||prior.approvedTaskId!==a.approvedTaskId||prior.retryOf!==cached.id)throw Error("이미 저장된 승인 시도가 다릅니다.");return inspectUnityDelivery(root,prior);}
      if(fs.existsSync(nextStage)&&fs.readdirSync(nextStage).length)throw Error("완료 기록 없는 Unity 시도 파일을 보존했습니다. 자동으로 덮어쓰지 않습니다.");
      fs.mkdirSync(nextStage,{recursive:true});if(fs.realpathSync(nextStage)!==nextStage)throw Error("연결된 Unity 시도 폴더를 사용하지 않습니다.");
      const outputs=request.files.map(f=>{const old=safePath(root,slash(path.relative(root,f.source)));if(!contained(oldStage,fs.realpathSync(old))||sha(old)!==f.sha256||fs.statSync(old).size!==f.bytes)throw Error("취소된 전달의 변환 파일이 변경됐습니다.");const next=safePath(nextStage,slash(path.relative(oldStage,old)));fs.mkdirSync(path.dirname(next),{recursive:true});if(!fs.existsSync(next))fs.copyFileSync(old,next,fs.constants.COPYFILE_EXCL);if(sha(next)!==f.sha256||fs.statSync(next).size!==f.bytes)throw Error("복사한 Unity 전달 파일이 다릅니다.");return {...f,source:next};});
      validateSources(a.projectRoot,a.object,a.versions);if(readUnityTarget(root).fingerprint!==target.fingerprint)throw Error("Unity 대상 설정이 변경됐습니다.");a.signal?.throwIfAborted();
      const next:UnityDelivery={...cached,id:nextId,contentId:id,approvedTaskId:a.approvedTaskId,retryOf:cached.id,createdAt:new Date().toISOString(),status:"queued",errors:[],warnings:[...cached.warnings,"명시적으로 승인한 새 작업에서 검증된 동일 전달 파일을 재사용합니다."],playbackVerified:false};delete next.guid;delete next.prefabPath;delete next.userPrefabPath;delete next.rig;
      const nextRequest={...request,requestId:nextId,resultPath:safePath(root,`Library/PartsmithGraphicsResults/${nextId}.json`),files:outputs};assertRequestBinding(root,next,nextRequest);
      write(path.join(nextStage,"request.json"),nextRequest);write(already,next);
      write(latestFile,{schemaVersion:1,contentId:id,id:nextId,approvedTaskId:a.approvedTaskId});
      a.signal?.throwIfAborted();write(safePath(root,`Library/PartsmithGraphicsInbox/${nextId}.json`),nextRequest);return next;
    }finally{if(retryLock!==undefined){fs.closeSync(retryLock);fs.unlinkSync(lockPath);}busy.delete(root);}
  }
  if(a.recoveryOnly)throw Error("저장된 Unity 전달 기록이 없습니다. 복구에서 새 요청을 만들지 않습니다.");
  if (busy.has(root)) throw Error("이 Unity 프로젝트의 다른 전달 작업을 처리 중입니다.");
  busy.add(root);
  const delivery: UnityDelivery = { id,contentId:id,...(a.approvedTaskId?{approvedTaskId:a.approvedTaskId}:{}),objectId:a.object.id,versionIds:a.versions.map(v=>v.id),profileFingerprint:target.fingerprint,converterVersion,createdAt:new Date().toISOString(),destination:dest,status:"queued",files:[],warnings:["가져오기만 요청했습니다. Play Mode·외형·변형 품질은 검증하지 않았습니다."],errors:[],playbackVerified:false };
  for(const clip of clips.filter(v=>!clipSettings.some(setting=>setting.versionId===v.id)))delivery.warnings.push(`동작 ${clip.slot}은 저장된 반복·루트 모션·FPS 계약이 없어 기존 importer 동작을 유지합니다. 이름으로 반복 설정을 추정하지 않습니다.`);
  let lock: number | undefined;
  const lockPath = safePath(root,"Library/PartsmithGraphicsPreparation.lock");
  try {
    fs.mkdirSync(path.dirname(lockPath),{recursive:true});
    try { lock=fs.openSync(lockPath,"wx"); fs.writeFileSync(lock,JSON.stringify({pid:process.pid,id})); } catch { throw Error("Unity 전달 잠금이 있습니다. 다른 작업이 끝났는지 확인하세요."); }
    const inboxDir=path.dirname(queue);
    if(fs.existsSync(inboxDir) && files(inboxDir).some(f=>f.endsWith(".json") && f!==queue)) throw Error("이미 대기 중인 Unity 전달이 있습니다. 먼저 기존 결과를 확인하세요.");
    const bridgeDest = safePath(root,"Assets/PartsmithGraphicsBridge/Editor/PartsmithGraphicsBridge.cs");
    const bridgeRecord = safePath(root,"Library/PartsmithGraphicsBridge.json");
    // Unity users delete Library routinely; keep a second ownership record beside the bridge (dot files are not imported).
    const bridgeKeep = safePath(root,"Assets/PartsmithGraphicsBridge/Editor/.partsmith-bridge.json");
    const bridgeHash=sha(bridgeSource);
    if(fs.existsSync(bridgeDest) && sha(bridgeDest)!==bridgeHash && !bridgeInstalledByApp(bridgeDest,[bridgeRecord,bridgeKeep])) { delivery.status="conflict"; delivery.errors.push("기존 Unity 그래픽 브리지 파일이 다릅니다. 사용자 코드와 참조를 보존했습니다."); return delivery; }
    const generated=safePath(root,dest+"/Generated"), previous=safePath(root,dest+"/Generated/partsmith-manifest.json");
    if(fs.existsSync(generated) && files(generated).length && !fs.existsSync(previous)) { delivery.status="conflict";delivery.errors.push("출처 기록 없는 Generated 폴더를 덮어쓰지 않았습니다.");return delivery; }
    if(fs.existsSync(previous)) {
      const prior=json(previous);
      if(prior.objectId!==a.object.id) { delivery.status="conflict";delivery.errors.push("기존 출력의 오브젝트가 다릅니다.");return delivery; }
      if(prior.profileFingerprint!==target.fingerprint){
        const priorRequest=typeof prior.requestId==="string"&&/^[a-f\d]{32}$/.test(prior.requestId)?safePath(root,`Library/PartsmithGraphicsStaging/${prior.requestId}/request.json`):undefined;
        const priorProfile=prior.pipeline?prior:priorRequest&&fs.existsSync(priorRequest)?profileRequest(priorRequest):{};
        if(priorProfile.pipeline!==target.pipeline || String(priorProfile.unityVersion).split(".")[0]!==target.unityVersion.split(".")[0]){delivery.status="conflict";delivery.errors.push("기존 출력의 렌더 파이프라인 또는 Unity 주 버전이 달라 호환성을 확인해야 합니다.");return delivery;}
        delivery.warnings.push("호환되는 Unity 대상 설정 변경을 새 전달에 반영합니다. 원본과 사용자 프리팹은 보존합니다.");
      }
      for(const f of prior.files??[]) if(!fs.existsSync(safePath(root,f.path)) || sha(safePath(root,f.path))!==f.sha256) { delivery.status="conflict";delivery.errors.push("Generated 파일이 외부에서 변경되어 보존했습니다: "+f.path);return delivery; }
    }
    fs.mkdirSync(staging,{recursive:true});
    const outputs: Output[]=[];
    let structure="sprite", expectedClips:string[]=[];
    if(sprite) {
      const out=path.join(staging,"Asset"+path.extname(source.path).toLowerCase());fs.copyFileSync(source.absolute,out);
      outputs.push({source:out,destination:dest+"/Generated/"+path.basename(out),sha256:sha(out),bytes:fs.statSync(out).size,kind:"image"});
    } else {
      if(!a.blenderPath || !fs.existsSync(a.blenderPath)) throw Error("모델과 텍스처를 검사할 Blender 실행 파일이 필요합니다.");
      const temp=fs.mkdtempSync(path.join(os.tmpdir(),"ps-gfx-"));
      try {
        const declared=combine ? inputs : inputs.filter(i=>i.versionId===source.versionId);
        let common=path.dirname(source.absolute);
        for(const input of declared)while(input.absolute!==common&&!contained(common,input.absolute))common=path.dirname(common);
        const inputRoot=path.join(temp,"input");fs.mkdirSync(inputRoot);
        const copied = declared.map(i=> {
          const local=safePath(inputRoot,path.relative(common,i.absolute));fs.mkdirSync(path.dirname(local),{recursive:true});fs.copyFileSync(i.absolute,local);return {original:i.absolute,local,sha256:i.sha256};
        });
        const spec=path.join(temp,"request.json");
        let nativeSource=copied.find(c=>c.original===source.absolute)!.local;
        let merge:unknown;
        if(combine){
          const combineSpec=path.join(temp,"combine.json"), combined=path.join(inputRoot,"combined-derivative.blend"), report=path.join(temp,"combine-report.json");
          if(fs.existsSync(combined))throw Error("Unity 합성 결과 경로가 입력 원본과 충돌합니다.");
          write(combineSpec,{source:nativeSource,inputRoot,files:copied,output:combined,report,clips:clips.map(v=>({name:v.slot,path:copied.find(c=>c.original===preferred.find(p=>p.versionId===v.id)!.absolute)!.local}))});
          a.signal?.throwIfAborted();
          await runProcess(a.blenderPath,["--background","--factory-startup","--disable-autoexec","--python-exit-code","1","--python",combineSource,"--",combineSpec]);
          a.signal?.throwIfAborted();
          const combinedReport=json(report);
          if(combinedReport.sourceChanged!==false || combinedReport.animationAuthored!==false || combinedReport.outputSha256!==sha(combined) || JSON.stringify(combinedReport.selectedClips)!==JSON.stringify(clips.map(v=>v.slot)))throw Error("리그·동작 합성의 원본·클립 검증 기록이 없습니다.");
          merge=combinedReport; nativeSource=combined;
          copied.push({original:combined,local:combined,sha256:sha(combined)});
        }
        // Planar editable BLEND preserves old UV layers; its validated active layer is the delivery UV0.
        const activeUvOnly=!!a.versions.find(version=>version.id===source.versionId)?.planarRepair;
        write(spec,{source:nativeSource,inputRoot,files:copied,output:path.join(temp,"export"),optimization,clipSettings,physicalSize,rigContract,activeUvOnly});
        a.signal?.throwIfAborted();
        await runProcess(a.blenderPath,["--background","--factory-startup","--disable-autoexec","--python-exit-code","1","--python",converterSource,"--",spec]);
        a.signal?.throwIfAborted();
        const converted=json(path.join(temp,"export/inspection.json"));
        if(rigContract?.exportPolicy==='auto-rig-fbx'&&sha(path.join(temp,'export/Asset.fbx'))!==source.sha256)throw Error('자동 리그의 검증된 FBX가 변환 중 다시 인코딩됐습니다.');
        if(!converted.structure || !Array.isArray(converted.clips)) throw Error("Blender 구조 검사 결과가 없습니다.");
        if(activeUvOnly&&(!Array.isArray(converted.exportUv)||!converted.exportUv.length||converted.exportUv.some((item:{uv0MatchesActive?:boolean;sourceLayersPreserved?:boolean})=>item.uv0MatchesActive!==true||item.sourceLayersPreserved!==true)))throw Error('평면 보완 원본의 활성 UV0·편집 레이어 보존 검사 기록이 없습니다.');
        if(rigType==='humanoid'){
          const evidence=json(path.join(temp,"export/rig.json"));
          if(rigContract?.exportPolicy==='auto-rig-fbx'){
            const bound=evidence.importBindRoundoff;
            if(!bound||bound.posePreserved!==true||bound.basisTolerance!==2e-4||bound.worldVertexTolerance!==1e-5||!Number.isFinite(bound.maximumBasisError)||bound.maximumBasisError>bound.basisTolerance||!Number.isFinite(bound.maximumWorldVertexDelta)||bound.maximumWorldVertexDelta>bound.worldVertexTolerance)throw Error('자동 리그 FBX의 바인드 포즈 허용 오차 검사 기록이 없습니다.');
          }
          if(evidence.schemaVersion!==1||evidence.sourceSha256!==sha(nativeSource)||JSON.stringify(evidence.contract)!==JSON.stringify(rigContract)||evidence.armatureCount!==1||!evidence.armatureName||!Array.isArray(evidence.parts)||evidence.parts.length!==converted.structure.meshes.length||evidence.parts.some((part:{meshName:string;vertices:number;normalizedWeights:boolean;armatureName:string})=>!part.normalizedWeights||part.armatureName!==evidence.armatureName||!converted.structure.meshes.some((mesh:{name:string;vertices:number})=>mesh.name===part.meshName&&mesh.vertices===part.vertices)))throw Error("Humanoid의 단일 리그·파트·웨이트 검사 근거가 없습니다.");
        }
        const sizeEvidence=json(path.join(temp,"export/physical-size.json"));
        if(sizeEvidence.schemaVersion!==1||sizeEvidence.sourceSha256!==sha(nativeSource)||sizeEvidence.originalPreserved!==true||JSON.stringify(normalizePhysicalSize(sizeEvidence.settings))!==JSON.stringify(physicalSize)||["x","y","z"].some(axis=>!Number.isFinite(sizeEvidence.dimensionsMeters?.[axis])||sizeEvidence.dimensionsMeters[axis]<0))throw Error("Blender의 실제 크기·원본 해시 검사 결과가 고정 요청과 다릅니다.");
        const animationManifest=json(path.join(temp,"export/animation.json"));
        if(animationManifest.schemaVersion!==1||JSON.stringify(animationManifest.clipSettings)!==JSON.stringify(clipSettings)||!Array.isArray(animationManifest.clips)||animationManifest.clips.length!==clipSettings.length)throw Error("Blender 동작 설정의 검사 근거가 고정 요청과 다릅니다.");
        for(const setting of clipSettings){const evidence=animationManifest.clips.find((clip:{name:string})=>clip.name===setting.name);if(!evidence||Math.abs(evidence.sourceFps-setting.fps)>.0001||!Number.isFinite(evidence.firstFrame)||!Number.isFinite(evidence.lastFrame)||evidence.lastFrame<=evidence.firstFrame)throw Error("Blender 동작 이름·FPS·프레임 범위 검사에 실패했습니다.");}
        const optimizationManifest=json(path.join(temp,"export/optimization.json"));
        if(optimizationManifest.schemaVersion!==1||JSON.stringify(graphicsUnityOptimization(optimizationManifest.settings??{}))!==JSON.stringify(optimization)||!Array.isArray(optimizationManifest.lods))throw Error("Blender 최적화 옵션 검사 결과가 고정 요청과 다릅니다.");
        if(optimization.lodEnabled&&(optimizationManifest.lods.length!==converted.structure.meshes.length||optimizationManifest.lods.some((lod:{source:string;derived:string;sourceTriangles:number;derivedTriangles:number})=>!converted.structure.meshes.some((mesh:{name:string})=>mesh.name===lod.source)||lod.derived!==lod.source+"__PS_LOD1"||!Number.isInteger(lod.derivedTriangles)||lod.derivedTriangles<1||lod.derivedTriangles>=lod.sourceTriangles)))throw Error("Blender LOD 감소·메시 연결 검증 결과가 없습니다.");
        const materialManifest=json(path.join(temp,"export/materials.json"));
        if(materialManifest.schemaVersion!==1 || !Array.isArray(materialManifest.materials) || !Array.isArray(materialManifest.originalImages) || !Array.isArray(materialManifest.derivedImages))throw Error("Blender 재질 역할 검사 결과가 없습니다.");
        if(new Set(materialManifest.materials.map((m:{name:string})=>m.name)).size!==materialManifest.materials.length)throw Error("Blender 재질 이름이 중복됩니다.");
        for(const image of [...materialManifest.originalImages,...materialManifest.derivedImages]){
          const file=safePath(path.join(temp,"export"),image.path);
          if(!image.path.startsWith("Textures/") || sha(file)!==image.sha256 || !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width<1 || image.height<1)throw Error("Blender 재질 텍스처 근거가 고정 파일과 다릅니다.");
        }
        if(combine && clips.some(v=>!converted.clips.includes(v.slot)))throw Error("Unity 변환에서 채택한 동작 클립이 누락됐습니다.");
        if(merge)write(path.join(temp,"export/inspection.json"),{...converted,merge});
        structure=digest(JSON.stringify(converted.structure)); expectedClips=converted.clips;
        delivery.warnings.push(...(converted.warnings??[]));
        if(fs.existsSync(previous) && json(previous).structure!==structure) { delivery.status="conflict";delivery.errors.push("모델의 메시·재질 슬롯·뼈 구조가 달라 기존 프리팹과 참조를 보존했습니다.");return delivery; }
        for(const f of files(path.join(temp,"export"))) {
          const relative=slash(path.relative(path.join(temp,"export"),f));
          const local=safePath(staging,relative);fs.mkdirSync(path.dirname(local),{recursive:true});fs.copyFileSync(f,local);
          if(relative==="inspection.json")continue;
          outputs.push({source:local,destination:dest+"/Generated/"+relative,sha256:sha(local),bytes:fs.statSync(local).size,kind:path.extname(local).slice(1)});
        }
      } finally {
        const tempRoot=fs.realpathSync(os.tmpdir());
        if(path.dirname(fs.realpathSync(temp))!==tempRoot)throw Error("Blender 임시 폴더 경로가 바뀌었습니다.");
        fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
      }
    }
    validateSources(a.projectRoot,a.object,a.versions);
    if(readUnityTarget(root).fingerprint!==target.fingerprint)throw Error("처리 중 Unity 대상 설정이 변경됐습니다.");
    a.signal?.throwIfAborted();
    const request: QueueRequest={schemaVersion:1,requestId:id,objectId:a.object.id,objectName:a.object.name,destination:dest,resultPath,profileFingerprint:target.fingerprint,unityVersion:target.unityVersion,pipeline:target.pipeline,converterVersion,structure,rigType,rigContract,mode:sprite?"sprite":"model",files:outputs,expectedClips,sources:inputs.map(i=>({path:i.absolute,sha256:i.sha256})),profileFiles:profileFiles(root,target),profileFingerprintVersion:2,...(target.profilePolicy?{profilePolicy:target.profilePolicy}:{}),spritePixelsPerUnit,optimization,clipSettings,...(!sprite?{materialManifest:dest+"/Generated/materials.json",physicalSize}:{})};
    // User code is not overwritten. Existing .meta files are deliberately never replaced.
    if(!fs.existsSync(bridgeDest)||sha(bridgeDest)!==bridgeHash){fs.mkdirSync(path.dirname(bridgeDest),{recursive:true});fs.copyFileSync(bridgeSource,bridgeDest);}
    write(bridgeRecord,{sha256:bridgeHash,converterVersion});write(bridgeKeep,{sha256:bridgeHash,converterVersion});
    delivery.files=outputs.map(o=>({path:o.destination,sha256:o.sha256,bytes:o.bytes,kind:o.kind}));
    write(path.join(staging,"request.json"),request); write(deliveryFile,delivery);
    a.signal?.throwIfAborted();
    write(queue,request);
    return delivery;
  } catch(e) {
    delivery.status="failed";delivery.errors.push(e instanceof Error?e.message:String(e));return delivery;
  } finally {
    if(lock!==undefined){fs.closeSync(lock);fs.unlinkSync(lockPath);}
    busy.delete(root);
  }
}

/** Stops only this queued request. An import already completed or in progress is never undone. */
export function cancelUnityDelivery(projectPath: string, delivery: UnityDelivery): UnityDelivery {
  const root=fs.realpathSync(projectPath);
  if(!/^[a-f\d]{32}$/.test(delivery.id))throw Error("Unity 전달 ID가 잘못됐습니다.");
  const report=safePath(root,`Library/PartsmithGraphicsResults/${delivery.id}.json`);
  if(fs.existsSync(report))return inspectUnityDelivery(root,delivery);
  const queue=safePath(root,`Library/PartsmithGraphicsInbox/${delivery.id}.json`);
  const staged=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/delivery.json`);
  if(!fs.existsSync(staged))return {...delivery,status:"failed",errors:[...delivery.errors,"대기 중인 Unity 전달 기록이 없습니다."],playbackVerified:false};
  const saved=json(staged);
  if(saved.id!==delivery.id||saved.objectId!==delivery.objectId||saved.profileFingerprint!==delivery.profileFingerprint||saved.converterVersion!==delivery.converterVersion)throw Error("취소 대상 Unity 전달 기록이 일치하지 않습니다.");
  const savedRequest=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/request.json`);
  if(!fs.existsSync(savedRequest))throw Error("취소 대상의 고정 Unity 요청이 없습니다.");
  assertRequestBinding(root,delivery,profileRequest(savedRequest));
  if(fs.existsSync(queue)){
    const request=json(queue);
    assertRequestBinding(root,delivery,request);
  }
  write(safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/cancelled.json`),{requestId:delivery.id,cancelledAt:new Date().toISOString()});
  if(fs.existsSync(queue))fs.unlinkSync(queue);
  if(fs.existsSync(report))return inspectUnityDelivery(root,delivery);
  const cancelled:UnityDelivery={...delivery,status:"failed",errors:[...delivery.errors,UNITY_CANCELLED],playbackVerified:false};
  write(staged,cancelled);return cancelled;
}

/** Polls only the existing delivery. Missing reports never queue or rerun anything. */
export function inspectUnityDelivery(projectPath: string, delivery: UnityDelivery): UnityDelivery {
  const result: UnityDelivery={...delivery,warnings:[...delivery.warnings],errors:[...delivery.errors],playbackVerified:false};
  delete result.rig;
  try {
    const root=fs.realpathSync(projectPath);
    if(!/^[a-f\d]{32}$/.test(delivery.id))throw Error("Unity 전달 ID가 잘못됐습니다.");
    const reportFile=safePath(root,`Library/PartsmithGraphicsResults/${delivery.id}.json`);
    if(!fs.existsSync(reportFile)){
      if(result.status==="queued"&&!fs.existsSync(safePath(root,`Library/PartsmithGraphicsInbox/${delivery.id}.json`)))throw Error("기존 Unity 요청 또는 처리 보고서가 사라졌습니다. 자동 재전송하지 않습니다.");
      if(!pendingProfileMatches(root,delivery)){result.status="conflict";result.errors.push("Unity 대상 프로필이 바뀌어 이전 검증을 재사용하지 않습니다.");}
      return result;
    }
    const requestPath=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/request.json`);
    if(!fs.existsSync(requestPath))throw Error("Unity 결과에 대응하는 고정 요청이 없습니다.");
    const request=profileRequest(requestPath);assertRequestBinding(root,delivery,request);
    // Completion still resolves GUIDs and computes the full target fingerprint before accepting evidence.
    if(!unityTargetProfileMatches(readUnityTarget(root),{fingerprint:delivery.profileFingerprint,fingerprintVersion:request.profileFingerprintVersion})||request.profileFingerprintVersion===2&&!unityProfileInventoryMatches(root,request)){result.status="conflict";result.errors.push("Unity 대상 프로필이 바뀌어 이전 검증을 재사용하지 않습니다.");return result;}
    const r=json(reportFile);
    if(r.requestId!==delivery.id || r.objectId!==delivery.objectId || r.profileFingerprint!==delivery.profileFingerprint || r.converterVersion!==delivery.converterVersion || !["imported","failed","conflict"].includes(r.status))throw Error("Unity 결과와 고정한 전달 요청이 다릅니다.");
    // Keep cancellation history in its immutable marker; a late valid receipt may win.
    // Only the exact host cancellation message is superseded, never real receipt failures.
    const marker=safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/cancelled.json`);
    if(r.status==="imported"&&fs.existsSync(marker)&&json(marker).requestId===delivery.id)result.errors=result.errors.filter(e=>e!==UNITY_CANCELLED);
    result.status=r.status;result.warnings=[...new Set([...result.warnings,...(r.warnings??[])])];result.errors=[...new Set([...result.errors,...(r.errors??[])])];
    if(r.status==="imported") {
      if(request.rigContract?.rigType==='humanoid'){
        const evidence=json(safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/rig.json`));
        const actual=r.rig;
        if(!actual||actual.rigType!=='humanoid'||actual.avatarValid!==true||actual.avatarHuman!==true||actual.sourceSha256!==evidence.sourceSha256||actual.versionId!==request.rigContract.versionId||JSON.stringify(actual.humanBones)!==JSON.stringify(request.rigContract.humanBones)||!Array.isArray(actual.parts)||actual.parts.length!==evidence.parts.length)throw Error("Unity 결과에 정확한 Humanoid Avatar·본 매핑·파트 검증이 없습니다.");
        for(const part of evidence.parts){const imported=actual.parts.find((value:{meshName:string})=>value.meshName===part.meshName);if(!imported||imported.partId!==part.partId||imported.meshId!==part.meshId||!Number.isInteger(imported.vertices)||imported.vertices<part.vertices||imported.boneCount<1||!imported.normalizedWeights)throw Error("Unity Humanoid의 파트·스킨 목록이 원본 검사와 다릅니다.");}
        result.rig=structuredClone(actual);
      }
      if(request.physicalSize){
        const evidence=json(safePath(root,`Library/PartsmithGraphicsStaging/${delivery.id}/physical-size.json`));
        if(!r.physicalSize||r.physicalSize.sourceSha256!==evidence.sourceSha256||JSON.stringify(normalizePhysicalSize(r.physicalSize.settings))!==JSON.stringify(normalizePhysicalSize(request.physicalSize)))throw Error("Unity 결과에 실제 크기 설정·원본 연결 검증이 없습니다.");
        for(const axis of ["x","y","z"] as const){const expected=evidence.dimensionsMeters[axis],actual=r.physicalSize.dimensionsMeters?.[axis];if(!Number.isFinite(actual)||Math.abs(actual-expected)>Math.max(.001,expected*.001))throw Error("Unity에 가져온 치수가 로컬 전달본 검사와 다릅니다: "+axis);}
      }
      const contracted=request.clipSettings??[];
      if(contracted.length){
        if(!Array.isArray(r.clipSettings)||r.clipSettings.length!==contracted.length)throw Error("Unity 결과에 고정 클립 설정 검증이 없습니다.");
        for(const clip of contracted){const actual=r.clipSettings.find((value:UnityClipSettings)=>value.versionId===clip.versionId&&value.name===clip.name);if(!actual||actual.loop!==clip.loop||actual.rootMotion!==clip.rootMotion||actual.lockRootRotation!==!clip.rootMotion||actual.lockRootHeightY!==!clip.rootMotion||actual.lockRootPositionXZ!==!clip.rootMotion||!Number.isFinite(actual.sourceFps)||!Number.isFinite(actual.importedFps)||Math.abs(actual.sourceFps-clip.fps)>.0001||Math.abs(actual.importedFps-clip.fps)>.0001)throw Error("Unity 결과의 반복·루트 모션·FPS가 고정 클립 계약과 다릅니다.");}
      }
      if(result.errors.length || !/^[a-f\d]{32}$/.test(r.guid??"") || r.prefabPath!==delivery.destination+"/Generated/Asset.prefab" || r.userPrefabPath!==delivery.destination+"/User/Asset.prefab")throw Error("Unity 프리팹 검증 정보가 없습니다.");
      for(const f of delivery.files)if(sha(safePath(root,f.path))!==f.sha256)throw Error("Unity에 전달한 원본 파일이 변경됐습니다: "+f.path);
      const prefab=safePath(root,r.prefabPath), userPrefab=safePath(root,r.userPrefabPath);
      if(!fs.existsSync(prefab)||!fs.existsSync(userPrefab)||!new RegExp("^guid:\\s*"+r.guid+"\\s*$","m").test(read(prefab+".meta")))throw Error("Unity 프리팹 파일 또는 GUID가 일치하지 않습니다.");
      result.guid=r.guid;result.prefabPath=r.prefabPath;result.userPrefabPath=r.userPrefabPath;
    }
  }catch(e){delete result.rig;result.status="failed";result.errors.push(e instanceof Error?e.message:String(e));}
  return result;
}
