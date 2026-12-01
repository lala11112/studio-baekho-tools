import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { animalMarkers, canonicalPoints, guessAnimalFront, guessAnimalMarkers, parseAnimalRigPlan, type AnimalBody, type AnimalFront, type AnimalMarker, type AnimalRigPlan, type Point3 } from '../shared/graphics-animal-rig';
import './graphics-animal-rig.css';

const PAD = .06;
const turns: Record<AnimalFront, number> = { 'neg-y': 0, 'pos-y': Math.PI, 'pos-x': -Math.PI / 2, 'neg-x': Math.PI / 2 };
const frontLabels: [AnimalFront, string][] = [['neg-y', '-Y'], ['pos-y', '+Y'], ['pos-x', '+X'], ['neg-x', '-X']];
type Loaded = { scene: THREE.Object3D; points: Float32Array };
type View = 'side' | 'front';

async function loadModel(url: string): Promise<Loaded> {
  const gltf = await new GLTFLoader().loadAsync(url), values: number[] = [], at = new THREE.Vector3();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(item => {
    const mesh = item as THREE.Mesh, position = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined;
    if (!position) return;
    // glTF is Y-up; joints are stored in Blender's Z-up axes.
    for (let i = 0; i < position.count; i++) { at.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld); values.push(at.x, -at.z, at.y); }
  });
  if (!values.length) throw Error('모델의 형태를 읽지 못했습니다.');
  return { scene: gltf.scene, points: Float32Array.from(values) };
}

/** Two still pictures of the model, framed exactly like the joint overlay drawn on top of them. */
function renderViews(loaded: Loaded, front: AnimalFront, size: Point3): Record<View, string> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), scene = new THREE.Scene(), holder = new THREE.Group();
  holder.rotation.y = turns[front]; holder.add(loaded.scene); scene.add(holder);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 2.4)); const light = new THREE.DirectionalLight(0xffffff, 1.6); scene.add(light);
  scene.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(holder, true).getCenter(new THREE.Vector3()), far = Math.max(...size) * 4;
  const shot = (direction: THREE.Vector3, width: number, height: number) => {
    const w = width * (1 + PAD * 2) / 2, h = height * (1 + PAD * 2) / 2, camera = new THREE.OrthographicCamera(-w, w, h, -h, far / 1000, far * 2), scale = 1100 / Math.max(w, h);
    camera.position.copy(center).addScaledVector(direction, far); camera.lookAt(center);
    light.position.copy(direction).add(new THREE.Vector3(.3, .8, .3));
    renderer.setSize(Math.max(64, Math.round(w * scale)), Math.max(64, Math.round(h * scale)), false);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  };
  try { return { side: shot(new THREE.Vector3(1, 0, 0), size[1], size[2]), front: shot(new THREE.Vector3(0, 0, 1), size[0], size[2]) }; }
  finally { holder.remove(loaded.scene); renderer.dispose(); renderer.forceContextLoss(); }
}

export function AnimalRigEditor({ url, sourceVersionId, body, plan, onClose, onSave }: {
  url: string; sourceVersionId: string; body: AnimalBody; plan?: AnimalRigPlan; onClose: () => void; onSave: (plan: AnimalRigPlan) => void;
}) {
  const saved = plan?.body === body && plan.sourceVersionId === sourceVersionId ? plan : undefined;
  const [loaded, setLoaded] = useState<Loaded>(), [error, setError] = useState(''), [views, setViews] = useState<Record<View, string>>();
  const [front, setFront] = useState<AnimalFront | undefined>(saved?.front), [ears, setEars] = useState(saved?.ears ?? true), [tail, setTail] = useState(saved?.tail ?? true);
  const [markers, setMarkers] = useState<Record<string, Point3>>(saved?.markers ?? {}), [selected, setSelected] = useState('');
  const dialog = useRef<HTMLDialogElement>(null), dragging = useRef<{ id: string; view: View; mirrored: boolean } | undefined>(undefined);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let dead = false;
    loadModel(url).then(value => { if (dead) return; setLoaded(value); setFront(current => current ?? guessAnimalFront(value.points, body)); })
      .catch(cause => { if (!dead) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { dead = true; };
  }, [url, body]);
  const canonical = useMemo(() => loaded && front ? canonicalPoints(loaded.points, front) : undefined, [loaded, front]);
  useEffect(() => {
    if (!loaded || !front || !canonical) return;
    try { setViews(renderViews(loaded, front, canonical.size)); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    setMarkers(current => {
      const guess = guessAnimalMarkers(canonical, body), keep = saved?.front === front;
      return Object.fromEntries(animalMarkers(body).map(item => [item.id, (keep ? current[item.id] : undefined) ?? guess[item.id]]));
    });
  }, [loaded, front, canonical, body]);
  const shown = animalMarkers(body, ears, tail), size = canonical?.size;
  const ready = !!size && shown.every(item => markers[item.id]);
  const move = (id: string, change: Partial<{ x: number; y: number; z: number }>) => setMarkers(current => {
    const item = shown.find(value => value.id === id), old = current[id];
    if (!item || !old) return current;
    const limit = (value: number, low = 0) => Math.min(1, Math.max(low, value));
    return { ...current, [id]: [item.paired ? limit(change.x ?? old[0], .505) : .5, limit(change.y ?? old[1]), limit(change.z ?? old[2])] };
  });
  const pointer = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { u: (event.clientX - box.left) / box.width * (1 + PAD * 2) - PAD, z: 1 - ((event.clientY - box.top) / box.height * (1 + PAD * 2) - PAD) };
  };
  /** Overlapping joints: the chosen one wins, otherwise the one whose centre is nearest. */
  const grab = (event: PointerEvent<SVGSVGElement>, view: View) => {
    if (!size) return;
    const { u, z } = pointer(event), width = view === 'side' ? size[1] : size[0], reach = Math.max(size[1], size[2]) * .022;
    const near = shown.flatMap(item => (view === 'front' && item.paired ? [false, true] : [false]).map(mirrored => {
      const at = markers[item.id], across = view === 'side' ? at[1] : mirrored ? 1 - at[0] : at[0];
      return { id: item.id, mirrored, distance: Math.hypot((across - u) * width, (at[2] - z) * size[2]) };
    })).filter(item => item.distance <= reach).sort((a, b) => Number(b.id === selected) - Number(a.id === selected) || a.distance - b.distance)[0];
    if (!near) return;
    event.currentTarget.setPointerCapture(event.pointerId); dragging.current = { id: near.id, view, mirrored: near.mirrored }; setSelected(near.id);
  };
  const drag = (event: PointerEvent<SVGSVGElement>) => {
    const active = dragging.current;
    if (!active) return;
    const { u, z } = pointer(event);
    move(active.id, active.view === 'side' ? { y: u, z } : { x: active.mirrored ? 1 - u : u, z });
  };
  const nudge = (event: KeyboardEvent) => {
    const step = event.shiftKey ? .02 : .004, moveBy = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[event.key];
    if (!moveBy || !selected || !markers[selected] || (event.target as HTMLElement).closest('select,input')) return;
    event.preventDefault();
    move(selected, { y: markers[selected][1] + moveBy[0], z: markers[selected][2] + moveBy[1] });
  };
  const draw = (view: View) => {
    if (!size || !ready) return null;
    const width = (view === 'side' ? size[1] : size[0]) * 1000, height = size[2] * 1000, unit = Math.max(size[1], size[2]) * 1000;
    const at = (point: Point3, mirrored = false): [number, number] => [(view === 'side' ? point[1] : mirrored ? 1 - point[0] : point[0]) * width, (1 - point[2]) * height];
    const copies = (item: AnimalMarker) => view === 'front' && item.paired ? [false, true] : [false];
    return (
      <svg className="gs-joint-overlay" data-view={view} viewBox={`${-width * PAD} ${-height * PAD} ${width * (1 + PAD * 2)} ${height * (1 + PAD * 2)}`} preserveAspectRatio="none"
        onPointerDown={event => grab(event, view)} onPointerMove={drag} onPointerUp={() => { dragging.current = undefined; }} onPointerCancel={() => { dragging.current = undefined; }}>
        {shown.flatMap(item => item.next && markers[item.next] ? copies(item).map(mirrored => { const [x1, y1] = at(markers[item.id], mirrored), [x2, y2] = at(markers[item.next!], mirrored);
          return <line key={`${item.id}-${mirrored}`} className={`gs-joint-line gs-joint-${item.group}`} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={unit * .006} />; }) : [])}
        {shown.flatMap(item => copies(item).map(mirrored => { const [cx, cy] = at(markers[item.id], mirrored);
          return <circle key={`${item.id}-${mirrored}`} className={`gs-joint gs-joint-${item.group}`} data-joint={mirrored ? undefined : item.id} data-selected={selected === item.id} cx={cx} cy={cy} r={unit * .012} strokeWidth={unit * .003}><title>{item.label}</title></circle>; }))}
        {shown.filter(item => item.id === selected).map(item => { const [x, y] = at(markers[item.id]); return <text key={item.id} className="gs-joint-label" x={x} y={y - unit * .025} fontSize={unit * .035} textAnchor="middle">{item.label}</text>; })}
      </svg>
    );
  };
  const save = () => {
    if (!size || !front) return;
    try { onSave(parseAnimalRigPlan({ schemaVersion: 1, sourceVersionId, body, front, ears: body === 'quadruped' && ears, tail: body === 'quadruped' && tail, size, markers: Object.fromEntries(animalMarkers(body, body === 'quadruped' && ears, body === 'quadruped' && tail).map(item => [item.id, markers[item.id]])) })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return createPortal(
    <dialog ref={dialog} className="gs-joint-dialog" data-testid="graphics-animal-editor" aria-label="관절 위치 맞추기" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={nudge}>
      <header>
        <strong>관절 위치 맞추기</strong>
        <span className="gs-joint-hint">점을 끌어 관절 위에 놓으세요 · 왼쪽만 맞추면 오른쪽은 같이 움직여요</span>
        <label>관절<select aria-label="관절 선택" value={selected} onChange={event => setSelected(event.target.value)}><option value="">겹치면 여기서 선택</option>{shown.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label>앞 방향<select aria-label="앞 방향" value={front ?? ''} onChange={event => setFront(event.target.value as AnimalFront)}>{frontLabels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {body === 'quadruped' && <>
          <label><input type="checkbox" checked={ears} onChange={event => setEars(event.target.checked)} />귀</label>
          <label><input type="checkbox" checked={tail} onChange={event => setTail(event.target.checked)} />꼬리</label>
        </>}
        <button type="button" disabled={!canonical} onClick={() => { if (canonical) { setMarkers(guessAnimalMarkers(canonical, body)); setError(''); } }}>자동으로 다시 찾기</button>
      </header>
      {error && <p role="alert" className="gs-joint-error">{error}</p>}
      <div className="gs-joint-views">
        {!views || !size ? <p role="status">{error ? '' : '모델을 불러오는 중…'}</p> : (['side', 'front'] as const).map(view => (
          <figure key={view} style={{ '--ratio': (view === 'side' ? size[1] : size[0]) / size[2], '--all': (size[0] + size[1]) / size[2] } as CSSProperties}>
            <img src={views[view]} alt={view === 'side' ? '왼쪽에서 본 모델' : '앞에서 본 모델'} draggable={false} />{draw(view)}
            <figcaption>{view === 'side' ? '옆 (앞쪽이 왼쪽)' : '앞'}</figcaption>
          </figure>))}
      </div>
      <footer>
        <button type="button" onClick={onClose}>취소</button>
        <button type="button" className="gs-primary" data-testid="graphics-animal-save" disabled={!ready} onClick={save}>이 위치 사용</button>
      </footer>
    </dialog>, document.body);
}

export function GraphicsAnimalRig({ url, sourceVersionId, body, markers, disabled, onBody, onPlan }: {
  url?: string; sourceVersionId?: string; body: AnimalBody; markers: unknown; disabled: boolean; onBody: (body: AnimalBody) => void; onPlan: (plan: AnimalRigPlan) => void;
}) {
  const [open, setOpen] = useState(false);
  const plan = useMemo(() => { try { return parseAnimalRigPlan(markers); } catch { return undefined; } }, [markers]);
  const ready = animalRigProblem(body, markers, sourceVersionId) === undefined;
  return (
    <section className="gs-animal-rig" data-testid="graphics-animal-rig">
      <div className="ui-chips" role="group" aria-label="동물 종류">
        {([['quadruped', '네 발 동물'], ['bird', '새']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={body === value} disabled={disabled} onClick={() => onBody(value)}>{label}</button>)}
      </div>
      <p className="gs-animal-state" data-ready={ready}>{ready ? '관절 위치를 맞췄어요' : '먼저 관절 위치를 확인해 주세요'}</p>
      <button type="button" data-testid="graphics-animal-open" disabled={disabled || !url || !sourceVersionId} onClick={() => setOpen(true)}>{ready ? '관절 위치 다시 보기' : '관절 위치 맞추기'}</button>
      {!url && sourceVersionId && <p className="gs-fine">이 모델에는 3D 미리보기가 없어 관절을 맞출 수 없어요.</p>}
      <small title="이 PC의 Auto-Rig Pro로 만들어요. Claude 호출과 유료 서비스 사용은 없어요.">Auto-Rig Pro · 무료</small>
      {open && url && sourceVersionId && <AnimalRigEditor url={url} sourceVersionId={sourceVersionId} body={body} plan={plan} onClose={() => setOpen(false)} onSave={value => { setOpen(false); onPlan(value); }} />}
    </section>
  );
}
/** Why the rig cannot be prepared yet, in the words shown beside the button. */
export function animalRigProblem(body: unknown, markers: unknown, sourceVersionId?: string): string | undefined {
  let plan: AnimalRigPlan;
  try { plan = parseAnimalRigPlan(markers); } catch { return '관절 위치를 먼저 맞추세요.'; }
  return plan.body !== body || sourceVersionId && plan.sourceVersionId !== sourceVersionId ? '모델이나 동물 종류가 바뀌었어요. 관절 위치를 다시 맞추세요.' : undefined;
}
